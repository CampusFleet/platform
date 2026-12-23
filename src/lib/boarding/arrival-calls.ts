/**
 * Bus arrival reminders for inbound shifts (server-only). Called after each live GPS fix
 * (POST /api/telematics/live), in the background.
 *
 * Load: at most one check per bus every 30 s (Redis NX), the trip plan is cached 45 s, and each student gets each
 * reminder once per trip (Redis NX, 6 h). No new requests from phones: it reuses the driver's GPS pings.
 *
 * - 10 minutes away: a normal notification ("Bus 4 reaches Sector 21 in about 10 min").
 * - 5 minutes away: a call-style ring (same as roll call: rings up to 3 times until answered), only for students who
 *   turned on "Call me when my bus is 5 min away" (notification_preferences.arrivalCall === true). Others get the
 *   normal notification at 5 minutes instead.
 * Students already boarded or checked in, and cancelled bookings, get nothing. Riders never see trip ids.
 */
import crypto from "node:crypto";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheGet, cacheSet, redis } from "@/lib/redis";
import { notifyUsers } from "@/lib/notifications/notify";
import { COMMUTER_ROLES, studentRecipientUserIds } from "@/lib/notifications/recipients";
import { ringUsers } from "@/lib/push/ring";
import { estimatedStopOffsets } from "@/lib/routes/stop-eta";
import { getTodayIST } from "@/lib/time-manager";
import { isCheckedIn, isOnList } from "./roll-call-rules";
import { arrivalLevel, displayMinutes, minutesToStopsAhead, type ArrivalStop } from "./arrival-call-rules";

const db = supabaseAdmin as any;
const TICK_S = 30;
const PLAN_TTL_S = 45;
const ONCE_TTL_S = 6 * 3600;

interface Plan {
  tripId: string;
  busNumber: string | null;
  currentStopIndex: number;
  stops: ArrivalStop[];
  offsets: number[] | null;
  /** stop id → students still to be picked up there. */
  waiting: Record<string, string[]>;
}

async function once(key: string, ttl: number): Promise<boolean> {
  if (!redis) return false; // without Redis we cannot promise "once", so we send nothing
  try {
    return (await redis.set(key, 1, { nx: true, ex: ttl })) === "OK";
  } catch {
    return false;
  }
}

async function loadPlan(busId: number): Promise<Plan | null> {
  const key = `arrive:plan:${busId}`;
  const hit = await cacheGet<{ plan: Plan | null }>(key);
  if (hit && typeof hit === "object" && "plan" in hit) return hit.plan;

  const today = getTodayIST();
  const { data: trip } = await db
    .from("trips")
    .select("id, route_id, shift_id, trip_date, current_stop_index, bus:buses(bus_number), shift:shifts(direction)")
    .eq("bus_id", busId)
    .eq("trip_date", today)
    .eq("status", "IN_PROGRESS")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  let plan: Plan | null = null;
  if (trip && trip.route_id && trip.shift?.direction === "HOME_TO_CAMPUS") {
    const cols = "student_id, status, roaming_status, boarding_stop_id";
    const [{ data: rs }, { data: onTrip }, loose] = await Promise.all([
      db.from("route_stops").select("stop_order, stop:stops(id, name, latitude, longitude)").eq("route_id", trip.route_id).order("stop_order"),
      db.from("bus_reservations").select(cols).eq("trip_id", trip.id),
      trip.shift_id
        ? db.from("bus_reservations").select(cols).is("trip_id", null).eq("shift_id", trip.shift_id).eq("reservation_date", trip.trip_date).eq("bus_id", busId)
        : Promise.resolve({ data: [] }),
    ]);
    const stops: ArrivalStop[] = ((rs || []) as any[])
      .filter((r) => r.stop && r.stop.latitude != null && r.stop.longitude != null)
      .map((r) => ({ id: String(r.stop.id), name: String(r.stop.name || "your stop"), latitude: Number(r.stop.latitude), longitude: Number(r.stop.longitude) }));
    const waiting: Record<string, string[]> = {};
    for (const r of [...(onTrip || []), ...((loose as any)?.data || [])] as any[]) {
      const res = { status: r.status, roamingStatus: r.roaming_status } as any;
      if (!r.student_id || !r.boarding_stop_id || !isOnList(res) || isCheckedIn(res)) continue;
      const list = (waiting[String(r.boarding_stop_id)] ||= []);
      if (!list.includes(String(r.student_id))) list.push(String(r.student_id));
    }
    const eta = stops.length > 1 ? await estimatedStopOffsets(String(trip.route_id), stops).catch(() => null) : null;
    plan = {
      tripId: String(trip.id),
      busNumber: trip.bus?.bus_number != null ? String(trip.bus.bus_number) : null,
      currentStopIndex: Number(trip.current_stop_index ?? 0),
      stops,
      offsets: eta?.offsets ?? null,
      waiting,
    };
  }
  await cacheSet(key, { plan }, PLAN_TTL_S, false);
  return plan;
}

/** users.id → their notification_preferences (students on this bus only). */
async function prefsOf(userIds: string[]): Promise<Map<string, Record<string, unknown>>> {
  if (!userIds.length) return new Map();
  const { data } = await db.from("users").select("id, notification_preferences").in("id", userIds);
  return new Map(((data || []) as any[]).map((u) => [String(u.id), (u.notification_preferences || {}) as Record<string, unknown>]));
}

export async function checkArrivalCalls(fix: { busId: string | number; latitude: number; longitude: number; speedKmh?: number | null }): Promise<void> {
  const busId = Number(String(fix.busId).replace(/[^0-9]/g, ""));
  if (!Number.isFinite(busId) || busId <= 0) return;
  if (!(await once(`arrive:tick:${busId}`, TICK_S))) return;

  const plan = await loadPlan(busId);
  if (!plan || !plan.stops.length) return;
  const ahead = minutesToStopsAhead(plan.stops, plan.currentStopIndex, fix, plan.offsets);
  const bus = plan.busNumber ? `Bus ${plan.busNumber}` : "Your bus";

  for (const s of ahead) {
    const level = arrivalLevel(s.minutes);
    const studentIds = plan.waiting[s.stopId] || [];
    if (!level || !studentIds.length) continue;
    const userIds = await studentRecipientUserIds(studentIds, COMMUTER_ROLES);
    if (!userIds.length) continue;
    const prefs = await prefsOf(userIds);
    const mins = displayMinutes(s.minutes);

    // Each reminder once per student per trip; the 5-minute one also counts as the 10-minute one.
    const due: { userId: string; ring: boolean }[] = [];
    for (const userId of userIds) {
      const p = prefs.get(userId) || {};
      if (level === "notice") {
        if (await once(`arrive:${plan.tripId}:notice:${userId}`, ONCE_TTL_S)) due.push({ userId, ring: false });
      } else {
        await once(`arrive:${plan.tripId}:notice:${userId}`, ONCE_TTL_S);
        if (await once(`arrive:${plan.tripId}:call:${userId}`, ONCE_TTL_S)) due.push({ userId, ring: p.arrivalCall === true });
      }
    }
    if (!due.length) continue;

    const data = {
      kind: "BUS_STOP",
      ...(plan.busNumber ? { busNumber: plan.busNumber } : {}),
      stopName: s.stopName,
      minutes: String(mins),
    };
    const title = `${bus} · ${mins} min away`;
    const message = `${bus} will reach ${s.stopName} in about ${mins} minute${mins === 1 ? "" : "s"}. Please be at the stop.`;
    const ringIds = due.filter((d) => d.ring).map((d) => d.userId);
    const plainIds = due.filter((d) => !d.ring).map((d) => d.userId);
    const jobs: Promise<unknown>[] = [];
    if (plainIds.length) {
      jobs.push(notifyUsers(plainIds, { title, message, url: "/portal", type: "BUS_ARRIVING", push: { data } }));
    }
    if (ringIds.length) {
      jobs.push(
        ringUsers(ringIds, {
          title,
          message,
          url: "/portal",
          type: "BUS_ARRIVING",
          // Riders never get trip ids, so the tag is a hash of trip + stop.
          tag: `busstop-${crypto.createHash("sha1").update(`${plan.tripId}:${s.stopId}`).digest("hex").slice(0, 20)}`,
          push: { data, actions: [{ action: "ack", title: "OK, going" }] },
        })
      );
    }
    await Promise.allSettled(jobs);
  }
}

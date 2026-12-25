import { db as typedDb } from "@/lib/supabaseClient";
import { cacheGet, cacheSet } from "@/lib/redis";
import { readBusFix } from "@/lib/telematics/last-location";
import { notifyUsers } from "@/lib/notifications/notify";
import { getTodayIST, getCurrentMinutesIST } from "@/lib/time-manager";
import { placeAt, type DayStep } from "./bus-day";
import { standbyUntilByTrip } from "./standby-server";
/**
 * Live positioning check (Task 6 of the fleet plan), server-only. Every 5 minutes (pg_cron → /api/cron/fleet-readiness):
 * for runs starting in the next 60 minutes, a bus counts as ready when it is inside the run's start area
 * (bus_zone_events), or when its day plan has it driving there now. Otherwise the campus's managers get one alert
 * ("Bus 50 is not at Haldwani depot, needed by 07:15"). Runs without a bus get "needs a bus". Buses with no GPS
 * in the last 30 minutes are reported as "position unknown" only once. Each alert is sent once (Redis, 12 h).
 */
const db = typedDb as any;
export const WATCH_AHEAD_MIN = 60;

export type Problem = "NEEDS_BUS" | "NOT_THERE" | "NO_GPS";

/**
 * Pure: is this bus ready for a run starting at `start` from `from`? `standbyUntil`: the bus waits at its depot
 * as a standby bus (fleet_standby STANDBY) until that minute, the run's chart lock: no NOT_THERE before it.
 * After the decision (CALLED) the normal rules apply.
 */
export function readinessOf(input: { insidePlaces: string[]; planSteps: DayStep[] | null; from: string; now: number; start: number; gpsFresh: boolean; standbyUntil?: number | null }): Problem | null {
  if (input.insidePlaces.includes(input.from)) return null;
  if (input.planSteps) {
    const at = placeAt(input.planSteps, input.now, "");
    // Planned to be on its way (empty drive or previous run) and the start is still ahead: not a problem yet.
    if (at === "road") return null;
  }
  if (!input.gpsFresh) return "NO_GPS";
  if (input.standbyUntil != null && input.now < input.standbyUntil) return null;
  return "NOT_THERE";
}

const fmt = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export async function watchReadiness(now = getCurrentMinutesIST(), date = getTodayIST()): Promise<{ checked: number; alerts: number }> {
  const { data: trips, error } = await db
    .from("trips")
    .select("id, route_id, bus_id, status, title, trip_kind, origin_campus_id, departure_time, shift:shifts(name, start_time, direction), route:routes(name, campus_id, destination_campus_id, origin_campus_id, rest_zone_id), bus:buses(bus_number)")
    .eq("trip_date", date)
    .eq("status", "SCHEDULED");
  if (error) return { checked: 0, alerts: 0 };
  const soon = (trips || []).filter((t: any) => {
    const [h, m] = String(t.shift?.start_time || t.departure_time || "").split(":").map(Number);
    const start = h * 60 + (m || 0);
    return Number.isFinite(start) && start >= now && start - now <= WATCH_AHEAD_MIN;
  });
  if (!soon.length) return { checked: 0, alerts: 0 };
  const busIds = Array.from(new Set(soon.map((t: any) => t.bus_id).filter((b: any) => b != null)));
  const [{ data: inside }, { data: steps }, { data: depots }, { data: campuses }, { data: multiDayHolds }] = await Promise.all([
    busIds.length ? db.from("bus_zone_events").select("bus_id, area_kind, area_id").is("left_at", null).in("bus_id", busIds) : { data: [] },
    busIds.length ? db.from("bus_day_plans").select("bus_id, seq, kind, from_place, to_place, start_min, end_min").eq("plan_date", date).in("bus_id", busIds).order("seq") : { data: [] },
    db.from("rest_zones").select("id, name"),
    db.from("campuses").select("id, name"),
    busIds.length
      ? db.from("trips").select("bus_id").eq("trip_kind", "INTER_CAMPUS").lt("trip_date", date).gte("hold_fleet_until_date", date).neq("status", "CANCELLED").in("bus_id", busIds)
      : { data: [] },
  ]);
  const standbyUntil = await standbyUntilByTrip(soon.map((t: any) => t.id), date).catch(() => new Map<string, number>());
  const awayBusIds = new Set<number>((multiDayHolds || []).map((h: any) => Number(h.bus_id)));
  const names = new Map<string, string>([...(depots || []).map((d: any) => [`depot:${d.id}`, `${d.name} depot`] as [string, string]), ...(campuses || []).map((c: any) => [`campus:${c.id}`, c.name] as [string, string])]);
  const insideBy = new Map<number, string[]>();
  for (const e of inside || []) {
    const place = e.area_kind === "REST_DEPOT" ? `depot:${e.area_id}` : `campus:${e.area_id}`;
    insideBy.set(Number(e.bus_id), [...(insideBy.get(Number(e.bus_id)) || []), place]);
  }
  const stepsBy = new Map<number, DayStep[]>();
  for (const s of steps || []) stepsBy.set(Number(s.bus_id), [...(stepsBy.get(Number(s.bus_id)) || []), { kind: s.kind, from: s.from_place, to: s.to_place, start: s.start_min, end: s.end_min }]);

  let alerts = 0;
  for (const t of soon as any[]) {
    const campus = t.origin_campus_id || t.route?.campus_id || t.route?.origin_campus_id || t.route?.destination_campus_id || null;
    const from = t.shift?.direction === "HOME_TO_CAMPUS" && t.route?.rest_zone_id ? `depot:${t.route.rest_zone_id}` : `campus:${campus}`;
    const [h, m] = String(t.shift?.start_time || t.departure_time || "").split(":").map(Number);
    const start = h * 60 + (m || 0);
    const runLabel = t.shift?.name || t.title || (t.trip_kind === "INTER_CAMPUS" ? "Inter-campus shuttle" : "shift");
    let problem: Problem | null;
    if (t.bus_id == null) problem = "NEEDS_BUS";
    else if (t.trip_kind !== "INTER_CAMPUS" && awayBusIds.has(Number(t.bus_id))) continue;
    else {
      const fix = await readBusFix(t.bus_id).catch(() => null);
      problem = readinessOf({ insidePlaces: insideBy.get(Number(t.bus_id)) || [], planSteps: stepsBy.get(Number(t.bus_id)) || null, from, now, start, gpsFresh: Boolean(fix && fix.ageSeconds <= 1800), standbyUntil: standbyUntil.get(t.id) ?? null });
    }
    if (!problem) continue;
    const key = `fleet:alert:${t.id}:${problem}`;
    if (await cacheGet<string>(key)) continue;
    await cacheSet(key, "1", 12 * 3600);
    const place = names.get(from) || "its start";
    const bus = t.bus?.bus_number != null ? `Bus ${t.bus.bus_number}` : "No bus";
    const msg =
      problem === "NEEDS_BUS"
        ? `${t.route?.name || "A route"}, ${runLabel} at ${fmt(start)} has no bus. Assign one on the dispatch board.`
        : problem === "NO_GPS"
        ? `${bus} has sent no position for 30 minutes. It is needed at ${place} by ${fmt(start)} (${runLabel}).`
        : `${bus} is not at ${place}. It is needed there by ${fmt(start)} for ${t.route?.name || "its route"}.`;
    let q = db.from("users").select("id").in("role", ["transport_manager", "transport_admin"]);
    if (campus) q = q.eq("campus_id", campus);
    const { data: users } = await q;
    const ids = (users || []).map((u: any) => u.id);
    await notifyUsers(ids, { title: problem === "NEEDS_BUS" ? "A run has no bus" : "Bus not in place", message: msg, url: `/transport-admin/trips?day=${date}`, type: "FLEET_READINESS" });
    alerts++;
  }
  return { checked: soon.length, alerts };
}

/** Marks the planned step a bus just reached as done (called on arrival, src/lib/fleet/zone-tracker.ts). */
export async function markStepReached(busId: number, place: string, atMs: number, date = getTodayIST()): Promise<void> {
  const minute = Math.round((((atMs / 60000 + 330) % 1440) + 1440) % 1440); // IST minutes
  const { data } = await db
    .from("bus_day_plans")
    .select("id, start_min")
    .eq("plan_date", date)
    .eq("bus_id", busId)
    .eq("to_place", place)
    .is("done_at", null)
    .lte("start_min", minute + 30)
    .order("seq")
    .limit(1)
    .maybeSingle();
  if (data) await db.from("bus_day_plans").update({ done_at: new Date(atMs).toISOString() }).eq("id", data.id);
}

import { db as typedDb } from "@/lib/supabaseClient";
import { getCampusScope, scopeAllows } from "@/lib/security/campus-scope";
import { notifyUsers } from "@/lib/notifications/notify";
import { writeAudit, actorFromSession, SYSTEM_ACTOR } from "@/lib/audit/log";
import { loadDriveTimes } from "./places";
import { depotPlace, campusPlace, type DayPlan } from "./bus-day";
import { findOverflows, shiftReadiness, type PlaceInfo } from "./capacity";
/**
 * Saved bus days, readiness and over-capacity fixes (Task 5 of the fleet plan), server-only.
 * Tables bus_day_plans and fleet_overflow_suggestions (migration 20270104). Never throws into the rollover.
 */
const db = typedDb as any;
type Who = { userId: string; role: string };

async function loadPlaces(): Promise<PlaceInfo[]> {
  const [c, z] = await Promise.all([
    db.from("campuses").select("id, name, parking_latitude, parking_bays"),
    db.from("rest_zones").select("id, name, fleet_capacity, campus_id, is_active"),
  ]);
  const out: PlaceInfo[] = [];
  for (const x of c.data || []) out.push({ place: campusPlace(x.id), name: `${x.name || "Campus"} parking`, capacity: x.parking_latitude != null && x.parking_bays != null ? Number(x.parking_bays) : null, campusId: x.id });
  for (const x of z.data || []) if (x.is_active !== false) out.push({ place: depotPlace(x.id)!, name: x.name, capacity: x.fleet_capacity != null ? Number(x.fleet_capacity) : null, campusId: x.campus_id || null });
  return out;
}

/** People to tell about a campus: its transport managers and admins (user_campuses), or all of them. */
async function campusManagers(campusId: string | null): Promise<string[]> {
  const { data: users } = await db.from("users").select("id, role").in("role", ["transport_manager", "transport_admin"]);
  const ids = (users || []).map((u: any) => u.id);
  if (!campusId || !ids.length) return ids;
  const { data: links, error } = await db.from("user_campuses").select("user_id").eq("campus_id", campusId).in("user_id", ids);
  return error ? ids : (links || []).map((l: any) => l.user_id);
}

/** After the rollover: save every bus's day and the over-capacity fixes for the date, and tell managers. */
export async function saveDayPlans(date: string, plan: DayPlan, tripIdOf: (routeId: string, shiftId: string) => string | null): Promise<{ saved: number; overflows: number }> {
  try {
    const rows: any[] = [];
    for (const [busId, steps] of Array.from(plan.days.entries())) {
      steps.forEach((s, i) =>
        rows.push({
          plan_date: date,
          bus_id: busId,
          seq: i + 1,
          kind: s.kind,
          from_place: s.from,
          to_place: s.to,
          start_min: Math.round(s.start),
          end_min: Math.round(s.end),
          route_id: s.routeId || null,
          shift_id: s.shiftId || null,
          trip_id: s.routeId && s.shiftId ? tripIdOf(s.routeId, s.shiftId) : null,
        })
      );
    }
    const del = await db.from("bus_day_plans").delete().eq("plan_date", date);
    if (del.error) return { saved: 0, overflows: 0 }; // migration 20270104 not applied
    if (rows.length) {
      const { error } = await db.from("bus_day_plans").insert(rows);
      if (error) console.warn("[fleet] day plans:", error.message);
    }
    const [places, drive] = await Promise.all([loadPlaces(), loadDriveTimes()]);
    const overflows = findOverflows({ days: plan.days, places, driveMin: (c, d) => drive.get(`${c}|${d}`) });
    await db.from("fleet_overflow_suggestions").delete().eq("plan_date", date).eq("status", "PENDING");
    const sugg: any[] = [];
    for (const o of overflows) {
      if (o.fixes.length === 0) sugg.push({ plan_date: date, campus_id: o.campusId, place: o.place, place_name: o.name, over_by: o.overBy });
      for (const f of o.fixes)
        sugg.push({ plan_date: date, campus_id: o.campusId, place: o.place, place_name: o.name, over_by: o.overBy, bus_id: f.busId, to_place: f.toPlace, to_place_name: f.toName, extra_empty_min: f.extraEmptyMin });
    }
    if (sugg.length) await db.from("fleet_overflow_suggestions").insert(sugg);
    for (const o of overflows) {
      const users = await campusManagers(o.campusId);
      await notifyUsers(users, {
        title: `${o.name} is over capacity`,
        message: `${o.load} buses planned where ${o.capacity} fit on ${date}.${o.fixes.some((f) => f.toPlace) ? " A fix is waiting for your approval on Trips." : ""}`,
        url: `/transport-admin/trips?day=${date}`,
        type: "FLEET_CAPACITY",
      });
    }
    return { saved: rows.length, overflows: overflows.length };
  } catch (e) {
    console.warn("[fleet] save day plans:", (e as Error).message);
    return { saved: 0, overflows: 0 };
  }
}

export interface DayFleet {
  readiness: { shiftId: string; runs: number; withBus: number; short: { place: string; name: string; count: number }[] }[];
  suggestions: { id: string; placeName: string; overBy: number; busNumber: string | null; toName: string | null; extraEmptyMin: number | null; status: string }[];
}

/** Readiness per shift and the open over-capacity fixes for a date (the caller's campuses). */
export async function getDayFleet(who: Who, date: string): Promise<DayFleet | null> {
  const scope = await getCampusScope(who);
  const [t, r, z, c, s] = await Promise.all([
    db.from("trips").select("route_id, shift_id, bus_id, status, shift:shifts(direction)").eq("trip_date", date).neq("status", "CANCELLED"),
    db.from("routes").select("id, campus_id, destination_campus_id, origin_campus_id, rest_zone_id"),
    db.from("rest_zones").select("id, name"),
    db.from("campuses").select("id, name"),
    db.from("fleet_overflow_suggestions").select("id, campus_id, place_name, over_by, bus_id, to_place_name, extra_empty_min, status, buses(bus_number)").eq("plan_date", date).order("created_at"),
  ]);
  if (t.error || r.error) return null;
  const route = new Map<string, any>((r.data || []).map((x: any) => [x.id, x]));
  const names = new Map<string, string>([...(z.data || []).map((x: any) => [`depot:${x.id}`, x.name] as [string, string]), ...(c.data || []).map((x: any) => [`campus:${x.id}`, x.name] as [string, string])]);
  const rows = (t.data || [])
    .map((x: any) => {
      const rt = route.get(x.route_id);
      const campus = rt ? rt.campus_id || rt.destination_campus_id || rt.origin_campus_id : null;
      if (!scopeAllows(scope, campus)) return null;
      const dir = x.shift?.direction;
      const from = dir === "HOME_TO_CAMPUS" && rt?.rest_zone_id ? `depot:${rt.rest_zone_id}` : campusPlace(campus);
      return { routeId: x.route_id, shiftId: x.shift_id, busId: x.bus_id, from };
    })
    .filter(Boolean) as { routeId: string; shiftId: string; busId: number | null; from: string }[];
  const readiness = shiftReadiness(rows).map((x) => ({ ...x, short: x.short.map((p) => ({ ...p, name: names.get(p.place) || "Not set" })) }));
  const suggestions = s.error
    ? []
    : (s.data || [])
        .filter((x: any) => scopeAllows(scope, x.campus_id))
        .map((x: any) => ({ id: x.id, placeName: x.place_name, overBy: x.over_by, busNumber: x.buses?.bus_number != null ? String(x.buses.bus_number) : null, toName: x.to_place_name, extraEmptyMin: x.extra_empty_min, status: x.status }));
  return { readiness, suggestions };
}

/**
 * Approve: the bus sleeps at the suggested depot tonight (its home depot from now, so tomorrow starts there) and
 * its planned night drive goes there. Dismiss: the plan stays, the warning stays visible.
 */
export async function decideOverflow(session: Who & Record<string, any>, id: string, decision: "APPROVE" | "DISMISS"): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data: sg } = await db.from("fleet_overflow_suggestions").select("*").eq("id", id).maybeSingle();
  if (!sg) return { ok: false, status: 404, error: "Suggestion not found." };
  const scope = await getCampusScope(session);
  if (!scopeAllows(scope, sg.campus_id)) return { ok: false, status: 403, error: "That campus is not one of yours." };
  if (sg.status !== "PENDING") return { ok: false, status: 409, error: "Already decided." };
  if (decision === "APPROVE") {
    if (!sg.bus_id || !sg.to_place?.startsWith("depot:")) return { ok: false, status: 409, error: "There is no fix to approve. Dismiss it or free a bay." };
    const depotId = sg.to_place.slice(6);
    const { error } = await db.from("buses").update({ home_rest_zone_id: depotId }).eq("id", sg.bus_id);
    if (error) return { ok: false, status: 500, error: "Could not move the bus." };
    const { data: last } = await db.from("bus_day_plans").select("id, seq, kind, to_place, end_min").eq("plan_date", sg.plan_date).eq("bus_id", sg.bus_id).order("seq", { ascending: false }).limit(1).maybeSingle();
    if (last) {
      if (last.kind === "EMPTY") await db.from("bus_day_plans").update({ to_place: sg.to_place }).eq("id", last.id);
      else
        await db.from("bus_day_plans").insert({ plan_date: sg.plan_date, bus_id: sg.bus_id, seq: last.seq + 1, kind: "EMPTY", from_place: last.to_place, to_place: sg.to_place, start_min: Number(last.end_min) || 0, end_min: (Number(last.end_min) || 0) + (Number(sg.extra_empty_min) || 0) });
    }
  }
  await db.from("fleet_overflow_suggestions").update({ status: decision === "APPROVE" ? "APPROVED" : "DISMISSED", decided_by: session.userId, decided_at: new Date().toISOString() }).eq("id", id);
  await writeAudit(session ? actorFromSession(session) : SYSTEM_ACTOR, { action: decision === "APPROVE" ? "FLEET_OVERFLOW_APPROVED" : "FLEET_OVERFLOW_DISMISSED", entity: "FleetOverflow", entityId: id, newValue: { busId: sg.bus_id, to: sg.to_place } });
  return { ok: true };
}

import { db as typedDb } from "@/lib/supabaseClient";
import { cacheDel, cacheGet, cacheSet } from "@/lib/redis";
import { getDistanceMatrix, type Coordinate } from "@/lib/road-distance";
import { notifyUsers } from "@/lib/notifications/notify";
import { writeAudit, SYSTEM_ACTOR } from "@/lib/audit/log";
import { getTodayIST, getCurrentMinutesIST } from "@/lib/time-manager";
import { combineRuns, type CombineRun } from "./combine";

/**
 * Outgoing combined runs (Task 10), server-only. Every 5 minutes (cron fleet-readiness) after a CAMPUS_TO_HOME
 * shift's final boarding chart locks: its runs from one campus are re-planned with combineRuns (smallest fitting
 * bus preferring assigned crew, 25% delay limit, 2 spare seats, night empty drives).
 *
 * Safeguards:
 * - Only marks the 36 h completion key after a valid run (transient errors use a 10 min retry backoff).
 * - Builds dynamic_route_plans strictly from runs that actually moved (never unmoved stops on partial failure).
 * - Invalidates ride:v2:<userId>, teacher-ride:<userId>, and trip:live:<tripId> caches after moving riders.
 * - Flags managers explicitly when the chosen smallest bus has no driver assigned yet.
 * - Road times come from place_road_times (Google, kept; migration 20270108); without road data nothing combines.
 */
const db = typedDb as any;
const LIVE = ["ASSIGNED", "SEAT_SELECTED"];
const DONE_TTL_S = 36 * 3600;
const RETRY_TTL_S = 600;

const minutes = (t: string | null | undefined) => {
  const [h, m] = String(t || "").split(":").map(Number);
  return Number.isFinite(h) ? h * 60 + (m || 0) : null;
};

async function roadTimes(points: Map<string, Coordinate>): Promise<((a: string, b: string) => number | undefined) | null> {
  const keys = Array.from(points.keys());
  const known = new Map<string, number>();
  if (keys.length > 1) {
    const { data } = await db.from("place_road_times").select("from_key, to_key, duration_min").in("from_key", keys).in("to_key", keys);
    for (const r of data || []) known.set(`${r.from_key}|${r.to_key}`, Number(r.duration_min));
  }

  // Query only origin/destination subsets that still have missing pairs, relying on tiled getDistanceMatrix (> 25 places safe).
  const missingOriginSet = new Set<string>();
  const missingDestSet = new Set<string>();
  for (const a of keys) {
    for (const b of keys) {
      if (a !== b && !known.has(`${a}|${b}`)) {
        missingOriginSet.add(a);
        missingDestSet.add(b);
      }
    }
  }

  if (missingOriginSet.size > 0 && missingDestSet.size > 0) {
    const origKeys = Array.from(missingOriginSet);
    const destKeys = Array.from(missingDestSet);
    const m = await getDistanceMatrix(
      origKeys.map((k) => points.get(k)!),
      destKeys.map((k) => points.get(k)!)
    ).catch(() => null);
    if (!m || !m.isRoadData || m.isDegradedFallback) return null;

    const rows: any[] = [];
    origKeys.forEach((a, i) =>
      destKeys.forEach((b, j) => {
        if (a === b) return;
        const d = m.durationsMins?.[i]?.[j];
        const km = m.distancesKm?.[i]?.[j];
        if (!Number.isFinite(d)) return;
        known.set(`${a}|${b}`, Number(d));
        rows.push({
          from_key: a,
          to_key: b,
          duration_min: Math.round(Number(d) * 100) / 100,
          distance_m: Math.round((Number(km) || 0) * 1000),
          updated_at: new Date().toISOString(),
        });
      })
    );
    if (rows.length) {
      await db.from("place_road_times").upsert(rows, { onConflict: "from_key,to_key" }).then(() => null, () => null);
    }
  }

  const stillMissing = keys.some((a) => keys.some((b) => a !== b && !known.has(`${a}|${b}`)));
  if (stillMissing) return null;

  return (a, b) => (a === b ? 0 : known.get(`${a}|${b}`));
}

export async function combineDueShifts(now = getCurrentMinutesIST(), date = getTodayIST()): Promise<{ groups: number; absorbed: number }> {
  const { data: trips, error } = await db
    .from("trips")
    .select("id, route_id, bus_id, shift_id, driver_id, conductor_id, status, manifest_locked, shift:shifts(name, start_time, end_time, direction), bus:buses(bus_number, capacity, home_rest_zone_id), route:routes(campus_id, destination_campus_id, origin_campus_id, rest_zone_id, direction)")
    .eq("trip_date", date)
    .eq("status", "SCHEDULED")
    .eq("manifest_locked", true)
    .not("bus_id", "is", null);
  if (error || !trips?.length) return { groups: 0, absorbed: 0 };
  const groups = new Map<string, any[]>();
  for (const t of trips as any[]) {
    if (t.shift?.direction !== "CAMPUS_TO_HOME") continue;
    const start = minutes(t.shift?.start_time);
    if (start == null || start <= now) continue;
    const campus = t.route?.campus_id || t.route?.destination_campus_id || t.route?.origin_campus_id;
    if (!campus) continue;
    const k = `${t.shift_id}|${campus}`;
    groups.set(k, [...(groups.get(k) || []), t]);
  }
  let done = 0;
  let absorbedTotal = 0;
  for (const [k, list] of Array.from(groups.entries())) {
    const marker = `fleet:combine:${date}:${k}`;
    if (await cacheGet<string>(marker)) continue;
    // Short in-flight lock first so overlapping ticks don't collide, while transient errors can retry after 10 min.
    await cacheSet(marker, "retry", RETRY_TTL_S);
    if (list.length < 2) {
      continue;
    }
    const [shiftId, campusId] = k.split("|");
    const r = await combineGroup(list, campusId, shiftId, date).catch((e) => {
      console.warn("[combine]", (e as Error).message);
      return { status: "retry" as const, absorbed: 0 };
    });
    if (r.status === "done") {
      await cacheSet(marker, "done", DONE_TTL_S);
      done++;
      absorbedTotal += r.absorbed;
    }
  }
  return { groups: done, absorbed: absorbedTotal };
}

async function combineGroup(
  list: any[],
  campusId: string,
  shiftId: string,
  date: string
): Promise<{ status: "done" | "retry"; absorbed: number }> {
  const tripIds = list.map((t) => t.id);
  const [{ data: res }, { data: tres }, { data: campus }] = await Promise.all([
    db.from("bus_reservations").select("trip_id, student_id, status, boarding_stop_id, student:students(user_id, auto_assigned_stop_id, primary_stop_id)").in("trip_id", tripIds).in("status", LIVE),
    db.from("teacher_reservations").select("trip_id, user_id, status, boarding_stop_id").in("trip_id", tripIds).eq("status", "ASSIGNED"),
    db.from("campuses").select("id, name, latitude, longitude, parking_latitude, parking_longitude").eq("id", campusId).maybeSingle(),
  ]);
  if (!campus?.latitude) return { status: "retry", absorbed: 0 };

  const studentUsersByTrip = new Map<string, Set<string>>();
  const teacherUsersByTrip = new Map<string, Set<string>>();
  const trackUser = (m: Map<string, Set<string>>, tripId: string, userId: string | null | undefined) => {
    if (!userId) return;
    const set = m.get(tripId) || new Set<string>();
    set.add(userId);
    m.set(tripId, set);
  };
  for (const r of res || []) trackUser(studentUsersByTrip, r.trip_id, r.student?.user_id);
  for (const r of tres || []) trackUser(teacherUsersByTrip, r.trip_id, r.user_id);

  const teacherUsers = Array.from(new Set((tres || []).map((x: any) => x.user_id)));
  const { data: rides } = teacherUsers.length ? await db.from("teacher_rides").select("user_id, stop_id").in("user_id", teacherUsers) : { data: [] };
  const rideStop = new Map((rides || []).map((x: any) => [x.user_id, x.stop_id]));
  // Where each rider gets off (their own stop going home).
  const dropOff = new Map<string, Map<string, number>>();
  const add = (trip: string, stop: string | null) => {
    if (!stop) return;
    const m = dropOff.get(trip) || new Map<string, number>();
    m.set(stop, (m.get(stop) || 0) + 1);
    dropOff.set(trip, m);
  };
  for (const r of res || []) add(r.trip_id, r.student?.auto_assigned_stop_id || r.student?.primary_stop_id || r.boarding_stop_id);
  for (const r of tres || []) add(r.trip_id, rideStop.get(r.user_id) || r.boarding_stop_id);

  const routeIds = Array.from(new Set(list.map((t) => t.route_id)));
  const { data: rs } = await db.from("route_stops").select("route_id, stop_id, stop_order, stop:stops(id, latitude, longitude)").in("route_id", routeIds).order("stop_order");
  const stopCoord = new Map<string, Coordinate>();
  for (const x of rs || []) if (x.stop) stopCoord.set(x.stop.id, { latitude: Number(x.stop.latitude), longitude: Number(x.stop.longitude) });
  const depotIds = Array.from(new Set(list.flatMap((t) => [t.route?.rest_zone_id, t.bus?.home_rest_zone_id]).filter(Boolean)));
  const { data: depots } = depotIds.length ? await db.from("rest_zones").select("id, latitude, longitude").in("id", depotIds) : { data: [] };

  const campusKey = `campus:${campusId}`;
  const points = new Map<string, Coordinate>();
  points.set(campusKey, { latitude: Number(campus.parking_latitude ?? campus.latitude), longitude: Number(campus.parking_longitude ?? campus.longitude) });
  for (const d of depots || []) points.set(`depot:${d.id}`, { latitude: Number(d.latitude), longitude: Number(d.longitude) });

  const runs: CombineRun[] = [];
  for (const t of list) {
    const rawOrder = (rs || []).filter((x: any) => x.route_id === t.route_id).map((x: any) => x.stop_id);
    const routeDir = String(t.route?.direction || "");
    // Morning HOME_TO_CAMPUS routes list stops outer -> campus; outgoing CAMPUS_TO_HOME shifts visit them campus -> outer.
    const order = routeDir !== "CAMPUS_TO_HOME" && routeDir !== "CAMPUS_TO_CAMPUS" ? [...rawOrder].reverse() : rawOrder;
    const drops = dropOff.get(t.id) || new Map();
    const stops = order.filter((s: string) => drops.has(s)).map((s: string) => ({ stopId: `stop:${s}`, riders: drops.get(s) || 0 }));
    // Riders whose stop is not on this route (rare): keep their run as it is.
    if (Array.from(drops.keys()).some((s) => !order.includes(s))) continue;
    for (const s of stops) points.set(s.stopId, stopCoord.get(s.stopId.slice(5))!);
    const end = t.route?.rest_zone_id ? `depot:${t.route.rest_zone_id}` : stops.length ? stops[stops.length - 1].stopId : campusKey;
    const home = t.bus?.home_rest_zone_id ? `depot:${t.bus.home_rest_zone_id}` : end;
    if (!points.has(end) || !points.has(home)) continue;
    const asPlanner = (p: string) => (p === campusKey ? "campus" : p);
    runs.push({
      tripId: t.id,
      busId: Number(t.bus_id),
      capacity: Number(t.bus?.capacity) || 0,
      hasDriver: Boolean(t.driver_id),
      hasConductor: Boolean(t.conductor_id),
      stops,
      endPlace: asPlanner(end),
      homePlace: asPlanner(home),
    });
  }
  if (runs.length < 2) return { status: "done", absorbed: 0 };
  const road = await roadTimes(points);
  // Missing / degraded road data is retryable so a single blip doesn't skip combining for the entire day.
  if (!road) return { status: "retry", absorbed: 0 };
  // The planner calls campus "campus"; stored road times are per campus.
  const time = (a: string, b: string) => road(a === "campus" ? campusKey : a, b === "campus" ? campusKey : b);

  // Tomorrow's morning need per depot ≈ routes ending there that ran an incoming run today (a stand-in until the
  // next day's plan exists); buses already sleeping there without an evening run.
  const { data: inToday } = await db.from("trips").select("route_id, bus_id, route:routes(rest_zone_id), shift:shifts(direction)").eq("trip_date", date).neq("status", "CANCELLED");
  const needTomorrow = new Map<string, number>();
  const eveningBuses = new Set<number>();
  for (const t of inToday || []) {
    if (t.shift?.direction === "HOME_TO_CAMPUS" && t.route?.rest_zone_id) needTomorrow.set(`depot:${t.route.rest_zone_id}`, (needTomorrow.get(`depot:${t.route.rest_zone_id}`) || 0) + 1);
    if (t.shift?.direction === "CAMPUS_TO_HOME" && t.bus_id != null) eveningBuses.add(Number(t.bus_id));
  }
  const { data: sleepers } = depotIds.length ? await db.from("buses").select("id, home_rest_zone_id").in("home_rest_zone_id", depotIds).eq("status", "ACTIVE") : { data: [] };
  const alreadyThere = new Map<string, number>();
  for (const b of sleepers || []) if (!eveningBuses.has(Number(b.id))) alreadyThere.set(`depot:${b.home_rest_zone_id}`, (alreadyThere.get(`depot:${b.home_rest_zone_id}`) || 0) + 1);

  const shift = list[0].shift;
  const s0 = minutes(shift?.start_time);
  const s1 = minutes(shift?.end_time);
  const { plan, savedMin, sleep } = combineRuns({ runs, time, shiftMinutes: s0 != null && s1 != null && s1 > s0 ? s1 - s0 : null, needTomorrow, alreadyThere });
  if (!plan.length) return { status: "done", absorbed: 0 };

  let absorbed = 0;
  let anyNeedsDriver = false;
  const lines: string[] = [];
  const cacheKeysToClear = new Set<string>();
  const auditSummary: any[] = [];

  for (const c of plan) {
    const kept = list.find((t) => t.id === c.tripId);
    const movedOk: string[] = [];
    const skipped: string[] = [];
    for (const from of c.absorbed) {
      const { data: r, error } = await db.rpc("move_riders_between_runs", { p_from_trip: from, p_to_trip: c.tripId, p_close_source: "CANCEL", p_where: campus.name, p_reason: "combined run", p_actor: null });
      if (error || !r?.ok) {
        console.warn("[combine] move:", error?.message || r?.error);
        skipped.push(from);
        continue;
      }
      movedOk.push(from);
      absorbed++;
      cacheKeysToClear.add(`trip:live:${from}`);
      for (const uid of Array.from(studentUsersByTrip.get(from) || [])) cacheKeysToClear.add(`ride:v2:${uid}`);
      for (const uid of Array.from(teacherUsersByTrip.get(from) || [])) cacheKeysToClear.add(`teacher-ride:${uid}`);
      const night = sleep.get(from);
      await db.from("bus_day_plans").update(night === "campus" || night === campusKey ? { kind: "PARK", to_place: campusKey } : { kind: "EMPTY" }).eq("trip_id", from).eq("kind", "RUN");
    }
    if (!movedOk.length) continue;
    cacheKeysToClear.add(`trip:live:${c.tripId}`);

    // Build stop sequence & demand strictly from runs that actually moved (never phantom stops from failed moves).
    const usedTripIds = new Set([c.tripId, ...movedOk]);
    const usedRuns = runs.filter((r) => usedTripIds.has(r.tripId));
    const entries = c.stops
      .map((s) => ({
        id: s.slice(5),
        demand: usedRuns.reduce((a, r) => a + (r.stops.find((x) => x.stopId === s)?.riders || 0), 0),
      }))
      .filter((e) => e.demand > 0);
    const seq = entries.map((e) => e.id);
    const demand = entries.map((e) => e.demand);

    await db
      .from("dynamic_route_plans")
      .upsert(
        {
          trip_id: c.tripId,
          route_id: kept?.route_id ?? null,
          plan_date: date,
          shift_id: shiftId,
          direction: "CAMPUS_TO_HOME",
          bus_id: c.busId,
          stop_sequence: seq,
          demand_per_stop: demand,
          skipped_stop_ids: [],
          total_demand: demand.reduce((a, b) => a + b, 0),
          current_reservations: demand.reduce((a, b) => a + b, 0),
          estimated_duration_mins: c.drivingMin,
          is_consolidated: true,
          merged_from_routes: Array.from(new Set([kept?.route_id, ...movedOk.map((id) => list.find((t) => t.id === id)?.route_id)].filter(Boolean))),
          status: "PLANNED",
          locked_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "trip_id" }
      );

    const needsDriver = !c.hasDriver;
    if (needsDriver) anyNeedsDriver = true;
    const baseLine = `Bus ${kept?.bus?.bus_number} takes the riders of ${movedOk.map((id) => `Bus ${list.find((t) => t.id === id)?.bus?.bus_number}`).join(", ")}`;
    lines.push(needsDriver ? `${baseLine} (no driver assigned yet — assign one before departure)` : baseLine);
    auditSummary.push({
      tripId: c.tripId,
      keptBusId: c.busId,
      keptCapacity: Number(kept?.bus?.capacity) || 0,
      hasDriver: c.hasDriver,
      hasConductor: Boolean(kept?.conductor_id),
      movedTrips: movedOk,
      skippedTrips: skipped,
    });
  }

  if (cacheKeysToClear.size) {
    await Promise.all(Array.from(cacheKeysToClear).map((key) => cacheDel(key).catch(() => {})));
  }
  if (!absorbed) return { status: "done", absorbed: 0 };
  await writeAudit(SYSTEM_ACTOR, { action: "OUTGOING_RUNS_COMBINED", entity: "Shift", entityId: shiftId, newValue: { date, campusId, plan: auditSummary, savedMin } });
  let q = db.from("users").select("id").in("role", ["transport_manager", "transport_admin"]);
  if (campusId) q = q.eq("campus_id", campusId);
  const { data: users } = await q;
  const ids = (users || []).map((u: any) => u.id);
  await notifyUsers(ids, {
    title: anyNeedsDriver ? `${shift?.name || "Evening shift"}: assign driver for combined run` : `${shift?.name || "Evening shift"}: runs combined`,
    message: `${lines.join("; ")}. About ${savedMin} min of driving saved.`,
    url: `/transport-admin/trips?day=${date}`,
    type: "FLEET_MERGE",
  });
  return { status: "done", absorbed };
}

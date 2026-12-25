import { db as typedDb } from "@/lib/supabaseClient";
import { notifyUsers } from "@/lib/notifications/notify";
import { writeAudit, SYSTEM_ACTOR } from "@/lib/audit/log";
import { getCampusScope, scopeAllows } from "@/lib/security/campus-scope";
import { getCurrentMinutesIST, getTodayIST } from "@/lib/time-manager";
import { invalidateTripLive } from "@/lib/trips/live-snapshot";
import { notifyRunBusChange } from "@/lib/manager/route-change-notify";
import { loadDriveTimes } from "./places";
import { UNKNOWN_DRIVE_MIN, placeAt, type DayStep } from "./bus-day";
import {
  calledCrewMessage,
  calledTail,
  decideAtChartLock,
  freedBusNote,
  freedCrewMessage,
  hhmm,
  planFreedBus,
  releasedCrewMessage,
  releasedTail,
  standbyManagerMessage,
  type Cover,
  type FreedDecision,
  type PlanStep,
  type StandbyDecision,
} from "./freed-bus";
/**
 * Freed bus after an incoming live merge (server-only). Table fleet_standby + rpcs set_freed_bus_plan /
 * finish_fleet_standby (migration 20270202). Rules in src/lib/fleet/freed-bus.ts.
 *
 * - applyFreedBus: called by executeDueMerges after the riders moved. Writes B's new day-plan tail (HOME /
 *   STANDBY / CAMPUS), saves a STANDBY row and tells B's crew. Falls back to today's behaviour (RUN → EMPTY,
 *   drive on to campus) when the plan or the migration is missing.
 * - decideDueStandbys: fleet cron (5 min), for STANDBY rows whose chart lock passed: RELEASED (another bus takes
 *   the run through manager_update_run or move_riders_between_runs) or CALLED (B drives in now). Errors → CALLED.
 */
const db = typedDb as any;
const LIVE_TRIP = ["SCHEDULED", "DELAYED"];
const minutesOf = (t: string | null | undefined): number | null => {
  const [h, m] = String(t || "").split(":").map(Number);
  return Number.isFinite(h) ? h * 60 + (m || 0) : null;
};
/** IST minutes after midnight of an instant. */
export const istMinutes = (ms: number) => Math.floor((((ms / 60000 + 330) % 1440) + 1440) % 1440);
/** Timestamp of IST minute `min` on `date`. */
export const istInstant = (date: string, min: number) => new Date(`${date}T${hhmm(min)}:00+05:30`).toISOString();
async function managersOf(campusId: string | null): Promise<string[]> {
  let q = db.from("users").select("id").in("role", ["transport_manager", "transport_admin"]);
  if (campusId) q = q.eq("campus_id", campusId);
  const { data } = await q;
  return (data || []).map((u: any) => u.id);
}
async function crewUsers(tripIds: string[]): Promise<string[]> {
  if (!tripIds.length) return [];
  const { data: t } = await db.from("trips").select("driver_id, conductor_id").in("id", tripIds);
  const staff = Array.from(new Set((t || []).flatMap((x: any) => [x.driver_id, x.conductor_id]).filter(Boolean)));
  if (!staff.length) return [];
  const { data: s } = await db.from("staff").select("user_id").in("id", staff);
  return (s || []).map((x: any) => x.user_id).filter(Boolean);
}
async function loadSteps(date: string, busId: number): Promise<PlanStep[]> {
  const { data } = await db.from("bus_day_plans").select("seq, kind, from_place, to_place, start_min, end_min, route_id, shift_id, trip_id").eq("plan_date", date).eq("bus_id", busId).order("seq");
  return (data || []).map((s: any) => ({
    seq: Number(s.seq),
    kind: s.kind,
    from: s.from_place,
    to: s.to_place,
    start: Number(s.start_min),
    end: Number(s.end_min),
    routeId: s.route_id ?? undefined,
    shiftId: s.shift_id ?? undefined,
    tripId: s.trip_id ?? null,
  }));
}
/**
 * Empty-drive minutes for the freed bus: depot ↔ campus from depot_drive_times; stop → depot from cached
 * place_road_times, else the campus ↔ depot drive (the stop lies on the way in), else 60 min.
 */
async function driveEstimator(campusId: string | null, stopKey: string | null, depotKeys: string[]): Promise<(a: string, b: string) => number> {
  const campusDrive = await loadDriveTimes().catch(() => new Map<string, number>());
  const road = new Map<string, number>();
  if (stopKey && depotKeys.length) {
    const { data } = await db.from("place_road_times").select("from_key, to_key, duration_min").eq("from_key", stopKey).in("to_key", depotKeys);
    for (const r of data || []) road.set(`${r.from_key}|${r.to_key}`, Number(r.duration_min));
  }
  const cd = (c: string | null, depot: string) => (c ? campusDrive.get(`${c}|${depot}`) : undefined);
  return (a, b) => {
    if (a === b) return 0;
    const hit = road.get(`${a}|${b}`);
    if (hit != null && Number.isFinite(hit)) return Math.ceil(hit);
    const [ka, ia] = a.split(":");
    const [kb, ib] = b.split(":");
    const v =
      ka === "depot" && kb === "campus" ? cd(ib, ia) : ka === "campus" && kb === "depot" ? cd(ia, ib) : ka === "stop" && kb === "depot" ? cd(campusId, ib) : undefined;
    return v != null && Number.isFinite(v) ? Math.ceil(v) : UNKNOWN_DRIVE_MIN;
  };
}
const stepJson = (s: DayStep) => ({ kind: s.kind, from: s.from, to: s.to, start: Math.round(s.start), end: Math.round(s.end), routeId: s.routeId || "", shiftId: s.shiftId && !s.shiftId.startsWith("adhoc:") ? s.shiftId : "", tripId: s.tripId || "" });
/** Today's behaviour: the run step becomes an empty drive on to campus. */
async function keepDrivingToCampus(fromTrip: string) {
  await db.from("bus_day_plans").update({ kind: "EMPTY" }).eq("trip_id", fromTrip).eq("kind", "RUN");
}
export interface FreedResult {
  decision: FreedDecision;
  note: string;
}
/** After a live merge moved B's riders: where B goes now. Never throws. */
export async function applyFreedBus(m: { from_trip: string; from_bus: string | null; merge_stop_id: string | null; merge_date: string; campus_id: string | null }, now = getCurrentMinutesIST()): Promise<FreedResult> {
  const fallback = (bus: string): FreedResult => ({ decision: "CAMPUS", note: freedBusNote(bus, "CAMPUS", null, null) });
  const busLabel = m.from_bus || "?";
  try {
    const { data: t } = await db.from("trips").select("id, bus_id, bus:buses(bus_number, home_rest_zone_id)").eq("id", m.from_trip).maybeSingle();
    if (!t?.bus_id) {
      await keepDrivingToCampus(m.from_trip);
      return fallback(busLabel);
    }
    const busId = Number(t.bus_id);
    const busNumber = String(t.bus?.bus_number ?? busLabel);
    const homeDepot = t.bus?.home_rest_zone_id ? `depot:${t.bus.home_rest_zone_id}` : null;
    const steps = await loadSteps(m.merge_date, busId);
    const laterIds = steps.filter((s) => s.kind === "RUN" && s.tripId && s.tripId !== m.from_trip).map((s) => s.tripId as string);
    const { data: later } = laterIds.length
      ? await db.from("trips").select("id, status, shift:shifts(name, start_time, booking_cutoff_minutes)").in("id", laterIds)
      : { data: [] };
    const lock = new Map<string, number>();
    const runOf = new Map<string, { name: string; start: number }>();
    for (const x of later || []) {
      const start = minutesOf(x.shift?.start_time);
      if (start == null || !LIVE_TRIP.includes(x.status)) continue;
      lock.set(x.id, start - Number(x.shift?.booking_cutoff_minutes ?? 30));
      runOf.set(x.id, { name: x.shift?.name || "run", start });
    }
    const at = m.merge_stop_id ? `stop:${m.merge_stop_id}` : `campus:${m.campus_id}`;
    const drive = await driveEstimator(m.campus_id, m.merge_stop_id ? at : null, homeDepot ? [homeDepot] : []);
    const plan = planFreedBus({ steps, mergedTripId: m.from_trip, now, at, homeDepot, drive, chartLock: (id) => lock.get(id) ?? null });
    if (!plan) {
      await keepDrivingToCampus(m.from_trip);
      return fallback(busNumber);
    }
    const standby = plan.standby
      ? {
          trip_id: plan.standby.tripId,
          campus_id: m.campus_id || "",
          depot_place: plan.standby.depot,
          decide_at: istInstant(m.merge_date, plan.standby.decideAt),
          reason: { mergedFrom: m.from_trip, why: plan.reason, driveToDepotMin: drive(at, plan.standby.depot), driveToCampusMin: drive(plan.standby.depot, `campus:${m.campus_id}`) },
        }
      : null;
    const { data: r, error } = await db.rpc("set_freed_bus_plan", { p_date: m.merge_date, p_bus_id: busId, p_from_seq: plan.fromSeq, p_steps: plan.steps.map(stepJson), p_standby: standby });
    if (error || !r?.ok) {
      console.warn("[standby] set plan:", error?.message || r?.error);
      await keepDrivingToCampus(m.from_trip);
      return fallback(busNumber);
    }
    const depotId = homeDepot?.slice(6) || null;
    const [{ data: zone }, { data: campus }] = await Promise.all([
      depotId ? db.from("rest_zones").select("name").eq("id", depotId).maybeSingle() : { data: null },
      m.campus_id ? db.from("campuses").select("name").eq("id", m.campus_id).maybeSingle() : { data: null },
    ]);
    const depotName = plan.decision === "CAMPUS" ? null : zone?.name || null;
    const decideAt = plan.standby?.decideAt ?? null;
    const run = plan.standby ? runOf.get(plan.standby.tripId) || null : null;
    await notifyUsers(await crewUsers([m.from_trip, ...(plan.standby ? [plan.standby.tripId] : [])]), {
      title: plan.decision === "HOME" ? "Drive home" : plan.decision === "STANDBY" ? "Wait at the depot" : "Drive on to campus",
      message: freedCrewMessage(busNumber, plan.decision, zone?.name || null, campus?.name || "campus", run, decideAt),
      type: "BUS_CHANGE_CREW",
    });
    await writeAudit(SYSTEM_ACTOR, { action: "FREED_BUS_PLANNED", entity: "Bus", entityId: String(busId), newValue: { decision: plan.decision, reason: plan.reason, standbyFor: plan.standby?.tripId ?? null } });
    return { decision: plan.decision, note: freedBusNote(busNumber, plan.decision, depotName, decideAt) };
  } catch (e) {
    console.warn("[standby] freed bus:", (e as Error).message);
    await keepDrivingToCampus(m.from_trip).catch(() => undefined);
    return fallback(busLabel);
  }
}
async function countSeats(table: "bus_reservations" | "teacher_reservations", tripIds: string[]): Promise<Map<string, number> | null> {
  const { data, error } = await db.from(table).select("trip_id").in("trip_id", tripIds).neq("status", "CANCELLED");
  if (error) return null;
  const m = new Map<string, number>(tripIds.map((id) => [id, 0]));
  for (const r of data || []) m.set(r.trip_id, (m.get(r.trip_id) || 0) + 1);
  return m;
}
/** Chart-lock decisions for standby buses whose lock time passed. */
export async function decideDueStandbys(nowMs = Date.now()): Promise<{ called: number; released: number; cancelled: number }> {
  const out = { called: 0, released: 0, cancelled: 0 };
  const { data: rows, error } = await db.from("fleet_standby").select("*").eq("status", "STANDBY").is("decided_at", null).lte("decide_at", new Date(nowMs).toISOString()).limit(20);
  if (error || !rows?.length) return out; // before migration 20270202: nothing to do
  for (const row of rows) {
    // Claim (two cron calls at once: only one decides).
    const { data: claimed } = await db.from("fleet_standby").update({ decided_at: new Date(nowMs).toISOString() }).eq("id", row.id).eq("status", "STANDBY").is("decided_at", null).select("id").maybeSingle();
    if (!claimed) continue;
    const status = await decideOne(row, nowMs).catch(async (e) => {
      console.warn("[standby] decide:", (e as Error).message);
      return callIn(row, null, { status: "CALLED", reason: "NO_DATA", riders: null, capacityWithoutB: 0 }, nowMs).then(() => "CALLED" as const);
    });
    if (status === "CALLED") out.called++;
    else if (status === "RELEASED") out.released++;
    else out.cancelled++;
  }
  return out;
}
async function finish(row: any, status: "CALLED" | "RELEASED" | "CANCELLED", reason: Record<string, unknown>, tail: { fromSeq: number; steps: DayStep[] } | null) {
  const { data, error } = await db.rpc("finish_fleet_standby", { p_id: row.id, p_status: status, p_reason: reason, p_from_seq: tail?.fromSeq ?? null, p_steps: tail ? tail.steps.map(stepJson) : null });
  if (error || !data?.ok) {
    // The plan tail could not be written; still close the row so readiness goes back to normal rules.
    console.warn("[standby] finish:", error?.message || data?.error);
    await db.from("fleet_standby").update({ status, reason }).eq("id", row.id).eq("status", "STANDBY");
  }
}
interface RunCtx {
  trip: any;
  busNumber: string;
  campusId: string | null;
  campusName: string;
  depotName: string | null;
  run: { name: string; start: number };
}
async function loadCtx(row: any): Promise<RunCtx | null> {
  const { data: trip } = await db
    .from("trips")
    .select("id, status, bus_id, route_id, shift_id, trip_date, route:routes(name, campus_id, destination_campus_id, origin_campus_id), shift:shifts(name, start_time), bus:buses(bus_number, capacity)")
    .eq("id", row.trip_id)
    .maybeSingle();
  if (!trip) return null;
  const campusId = row.campus_id || trip.route?.campus_id || trip.route?.destination_campus_id || trip.route?.origin_campus_id || null;
  const depotId = String(row.depot_place || "").startsWith("depot:") ? String(row.depot_place).slice(6) : null;
  const [{ data: c }, { data: z }] = await Promise.all([
    campusId ? db.from("campuses").select("name").eq("id", campusId).maybeSingle() : { data: null },
    depotId ? db.from("rest_zones").select("name").eq("id", depotId).maybeSingle() : { data: null },
  ]);
  return {
    trip,
    busNumber: String(trip.bus?.bus_number ?? row.bus_id),
    campusId,
    campusName: c?.name || "campus",
    depotName: z?.name || null,
    run: { name: trip.shift?.name || "run", start: minutesOf(trip.shift?.start_time) ?? 0 },
  };
}
async function callIn(row: any, ctx: RunCtx | null, d: StandbyDecision, nowMs: number): Promise<void> {
  const c = ctx || (await loadCtx(row));
  const steps = await loadSteps(row.plan_date, Number(row.bus_id));
  const drive = await driveEstimator(c?.campusId ?? null, null, []);
  const depot = row.depot_place || "";
  const tail = calledTail(steps, row.trip_id, istMinutes(nowMs), drive(depot, `campus:${c?.campusId}`));
  const message = c ? standbyManagerMessage(d, c.busNumber, c.depotName, c.campusName, c.run) : `Bus ${row.bus_id} called to campus.`;
  await finish(row, "CALLED", { decision: d, message }, tail);
  if (!c) return;
  await notifyUsers(await crewUsers([row.trip_id]), { title: "Come to campus now", message: calledCrewMessage(c.busNumber, c.campusName, c.run), type: "BUS_CHANGE_CREW" });
  await notifyUsers(await managersOf(c.campusId), { title: `Bus ${c.busNumber} called in`, message, url: "/transport-manager/trips", type: "FLEET_STANDBY" });
  await writeAudit(SYSTEM_ACTOR, { action: "STANDBY_CALLED", entity: "Bus", entityId: String(row.bus_id), newValue: { decision: d } });
}
async function decideOne(row: any, nowMs: number): Promise<"CALLED" | "RELEASED" | "CANCELLED"> {
  const ctx = await loadCtx(row);
  if (!ctx || !LIVE_TRIP.includes(ctx.trip.status) || Number(ctx.trip.bus_id) !== Number(row.bus_id)) {
    await finish(row, "CANCELLED", { why: ctx ? "the run changed bus, started or was cancelled" : "run not found" }, null);
    return "CANCELLED";
  }
  const { trip } = ctx;
  // Riders: every non-cancelled seat on the run (chart, needs_confirmation pending or confirmed, leave-early, teachers).
  const [st, te] = await Promise.all([countSeats("bus_reservations", [trip.id]), countSeats("teacher_reservations", [trip.id])]);
  const riders = st && te ? (st.get(trip.id) || 0) + (te.get(trip.id) || 0) : null;
  // Buses still waiting at a depot are not at campus.
  const { data: waiting } = await db.from("fleet_standby").select("bus_id").eq("plan_date", row.plan_date).eq("status", "STANDBY");
  const standbyBuses = new Set<number>((waiting || []).map((w: any) => Number(w.bus_id)));
  const covers: Cover[] = [];
  // 1. Other runs of the shift on the same route.
  const { data: same } = await db.from("trips").select("id, bus_id, status, bus:buses(bus_number, capacity)").eq("trip_date", row.plan_date).eq("shift_id", trip.shift_id).eq("route_id", trip.route_id).neq("id", trip.id).not("bus_id", "is", null);
  const sameLive = (same || []).filter((x: any) => LIVE_TRIP.includes(x.status) && !standbyBuses.has(Number(x.bus_id)));
  if (sameLive.length) {
    const ids = sameLive.map((x: any) => x.id);
    const [bs, ts] = await Promise.all([countSeats("bus_reservations", ids), countSeats("teacher_reservations", ids)]);
    for (const x of sameLive)
      covers.push({ kind: "SAME_ROUTE_RUN", tripId: x.id, busId: Number(x.bus_id), busNumber: String(x.bus?.bus_number ?? x.bus_id), capacity: x.bus?.capacity != null ? Number(x.bus.capacity) : null, booked: bs && ts ? (bs.get(x.id) || 0) + (ts.get(x.id) || 0) : null });
  }
  // 2. Idle buses of the campus that are at campus (GPS visit open now, or the day plan has them there at departure).
  if (ctx.campusId) {
    const [{ data: buses }, { data: shiftRuns }, { data: inside }, { data: crew }] = await Promise.all([
      db.from("buses").select("id, bus_number, capacity, status").eq("campus_id", ctx.campusId).eq("status", "ACTIVE"),
      db.from("trips").select("bus_id, status").eq("trip_date", row.plan_date).eq("shift_id", trip.shift_id).not("bus_id", "is", null),
      db.from("bus_zone_events").select("bus_id, area_kind").is("left_at", null).eq("campus_id", ctx.campusId).in("area_kind", ["CAMPUS_GATE", "CAMPUS_PARKING"]),
      db.from("bus_crew_assignments").select("bus_id, driver_id"),
    ]);
    const busy = new Set<number>((shiftRuns || []).filter((x: any) => x.status !== "CANCELLED").map((x: any) => Number(x.bus_id)));
    const here = new Set<number>((inside || []).map((x: any) => Number(x.bus_id)));
    const driver = new Map<number, boolean>((crew || []).map((x: any) => [Number(x.bus_id), Boolean(x.driver_id)]));
    const candidates = (buses || []).filter((b: any) => Number(b.id) !== Number(row.bus_id) && !busy.has(Number(b.id)) && !standbyBuses.has(Number(b.id)));
    for (const b of candidates) {
      let atCampus = here.has(Number(b.id));
      if (!atCampus) {
        const steps = await loadSteps(row.plan_date, Number(b.id));
        atCampus = steps.length > 0 && placeAt(steps, ctx.run.start, "") === `campus:${ctx.campusId}`;
      }
      if (atCampus) covers.push({ kind: "IDLE", busId: Number(b.id), busNumber: String(b.bus_number ?? b.id), capacity: b.capacity != null ? Number(b.capacity) : null, hasDriver: driver.get(Number(b.id)) === true });
    }
  }
  const d = decideAtChartLock({ riders, covers });
  if (d.status === "CALLED") {
    await callIn(row, ctx, d, nowMs);
    return "CALLED";
  }
  // RELEASED: the covering bus takes the run with the existing atomic functions.
  let ok = false;
  if (d.cover.kind === "IDLE") {
    const { data: crew } = await db.from("bus_crew_assignments").select("driver_id, conductor_id").eq("bus_id", d.cover.busId).maybeSingle();
    const { data: r, error } = await db.rpc("manager_update_run", { p_trip_id: trip.id, p_bus_id: d.cover.busId, p_driver_id: crew?.driver_id || "", p_conductor_id: crew?.conductor_id || "", p_actor: null, p_actor_role: "system" });
    ok = !error && Boolean(r?.ok);
    if (ok) {
      await invalidateTripLive(trip.id);
      await notifyRunBusChange([{ trip_id: trip.id, out: Number(row.bus_id), in: d.cover.busId }]);
    } else console.warn("[standby] manager_update_run:", error?.message || r?.error);
  } else {
    const { data: r, error } = await db.rpc("move_riders_between_runs", { p_from_trip: trip.id, p_to_trip: d.cover.tripId, p_close_source: "CANCEL", p_where: ctx.campusName, p_reason: "standby bus not needed", p_actor: null });
    ok = !error && Boolean(r?.ok);
    if (ok) await Promise.all([invalidateTripLive(trip.id), invalidateTripLive(d.cover.tripId)]);
    else console.warn("[standby] move riders:", error?.message || r?.error);
  }
  if (!ok) {
    await callIn(row, ctx, { status: "CALLED", reason: "NO_SINGLE_BUS", riders: d.riders, capacityWithoutB: d.capacityWithoutB }, nowMs);
    return "CALLED";
  }
  const steps = await loadSteps(row.plan_date, Number(row.bus_id));
  const drive = await driveEstimator(ctx.campusId, null, []);
  const tail = releasedTail(steps, trip.id, row.depot_place || "", drive);
  const message = standbyManagerMessage(d, ctx.busNumber, ctx.depotName, ctx.campusName, ctx.run);
  await finish(row, "RELEASED", { decision: d, message }, tail);
  await notifyUsers(await crewUsers([row.trip_id]).catch(() => []), { title: "Not needed", message: releasedCrewMessage(ctx.busNumber, ctx.depotName, ctx.run, d.cover.busNumber), type: "BUS_CHANGE_CREW" });
  await notifyUsers(await managersOf(ctx.campusId), { title: `Bus ${ctx.busNumber} stays at the depot`, message, url: "/transport-manager/trips", type: "FLEET_STANDBY" });
  await writeAudit(SYSTEM_ACTOR, { action: "STANDBY_RELEASED", entity: "Bus", entityId: String(row.bus_id), newValue: { decision: d } });
  return "RELEASED";
}
/** STANDBY buses and their run for readiness-watch: trip id → chart lock (IST minutes). */
export async function standbyUntilByTrip(tripIds: string[], date = getTodayIST()): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  if (!tripIds.length) return m;
  const { data, error } = await db.from("fleet_standby").select("trip_id, decide_at").eq("plan_date", date).eq("status", "STANDBY").in("trip_id", tripIds);
  if (error) return m;
  for (const r of data || []) m.set(r.trip_id, istMinutes(Date.parse(r.decide_at)));
  return m;
}
export interface StandbyRow {
  id: string;
  busNumber: string;
  status: "STANDBY" | "CALLED" | "RELEASED" | "CANCELLED";
  decideAt: string;
  run: string;
  routeName: string | null;
  note: string;
}
/** The caller's campuses' standby buses for a date (GET /api/transport-manager/standby). No trip ids. */
export async function listStandby(who: { userId: string; role: string }, date = getTodayIST()): Promise<StandbyRow[]> {
  const { data, error } = await db
    .from("fleet_standby")
    .select("id, campus_id, status, decide_at, depot_place, reason, bus:buses(bus_number), trip:trips(route:routes(name), shift:shifts(name, start_time))")
    .eq("plan_date", date)
    .order("decide_at");
  if (error) return [];
  const scope = await getCampusScope(who);
  const rows = (data || []).filter((r: any) => scopeAllows(scope, r.campus_id));
  const depotIds = Array.from(new Set(rows.map((r: any) => String(r.depot_place || "")).filter((p: string) => p.startsWith("depot:")).map((p: string) => p.slice(6))));
  const { data: zones } = depotIds.length ? await db.from("rest_zones").select("id, name").in("id", depotIds) : { data: [] };
  const zoneName = new Map<string, string>((zones || []).map((z: any) => [z.id, z.name]));
  return rows.map((r: any) => {
    const bus = String(r.bus?.bus_number ?? "?");
    const start = minutesOf(r.trip?.shift?.start_time);
    const run = `${start != null ? `${hhmm(start)} ` : ""}${r.trip?.shift?.name || "run"}`;
    const depot = zoneName.get(String(r.depot_place || "").slice(6)) || null;
    const note =
      r.status === "STANDBY"
        ? freedBusNote(bus, "STANDBY", depot, istMinutes(Date.parse(r.decide_at)))
        : typeof r.reason?.message === "string"
        ? r.reason.message
        : r.status === "CANCELLED"
        ? `Bus ${bus}: standby ended (the run changed).`
        : `Bus ${bus}: ${r.status.toLowerCase()}.`;
    return { id: r.id, busNumber: bus, status: r.status, decideAt: r.decide_at, run, routeName: r.trip?.route?.name || null, note };
  });
}

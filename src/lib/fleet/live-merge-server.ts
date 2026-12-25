import { db as typedDb } from "@/lib/supabaseClient";
import { cacheGet, cacheSet } from "@/lib/redis";
import { readBusFix } from "@/lib/telematics/last-location";
import { stopAtPosition } from "@/lib/gate/decision";
import { notifyUsers } from "@/lib/notifications/notify";
import { getCampusScope, scopeAllows } from "@/lib/security/campus-scope";
import { writeAudit, actorFromSession, SYSTEM_ACTOR } from "@/lib/audit/log";
import { getTodayIST } from "@/lib/time-manager";
import { isSafeId } from "@/lib/security/safe-id";
import { decideMerge, UNDO_SECONDS, type LiveRun } from "./live-merge";
import { applyFreedBus } from "./standby-server";
/**
 * Incoming merges at merge stops (Task 9), server-only. Table live_merges (migration 20270107).
 *
 * 1. A running incoming bus reaches a merge stop (GPS, zone-tracker → checkLiveMerge).
 * 2. Another running incoming bus of the same day whose route has that stop is inside the stop's area too.
 * 3. decideMerge says one can go → PENDING merge, executes in 2 minutes; both crews are told to hold, the campus's
 *    managers get an Undo link (platform policy: automatic, 2-minute undo).
 * 4. executeDueMerges (next GPS reading or the 5-minute cron) moves the riders with move_riders_between_runs
 *    (trip + bus, teachers, notifications); the bus taken off goes home, waits at its depot (standby) or drives on
 *    to campus (applyFreedBus, src/lib/fleet/standby-server.ts; day plan updated).
 */
const db = typedDb as any;
const LIVE = ["ASSIGNED", "SEAT_SELECTED", "BOARDED"];

async function isMergeStop(stopId: string): Promise<boolean> {
  const key = `fleet:mergestop:${stopId}`;
  const hit = await cacheGet<boolean>(key);
  if (hit != null) return hit;
  const [{ data: s }, { data: mp }] = await Promise.all([
    db.from("stops").select("is_bus_merge_stop").eq("id", stopId).maybeSingle(),
    db.from("bus_merge_points").select("id").eq("stop_id", stopId).neq("is_active", false).limit(1),
  ]);
  const yes = Boolean(s?.is_bus_merge_stop) || Boolean(mp?.length);
  await cacheSet(key, yes, 600);
  return yes;
}

async function liveRun(t: any, stopId: string): Promise<LiveRun | null> {
  const { data: rs } = await db.from("route_stops").select("stop_id, stop_order").eq("route_id", t.route_id).order("stop_order");
  const order = (rs || []).map((x: any) => x.stop_id);
  const at = order.indexOf(stopId);
  if (at < 0) return null;
  const ahead = order.slice(at);
  const [{ data: res }, { data: tch }] = await Promise.all([
    db.from("bus_reservations").select("status, boarding_stop_id").eq("trip_id", t.id).in("status", LIVE),
    db.from("teacher_reservations").select("status, boarding_stop_id").eq("trip_id", t.id).in("status", ["ASSIGNED", "BOARDED"]),
  ]);
  const all = [...(res || []), ...(tch || [])];
  const pending = new Map<string, number>();
  for (const r of all) if (r.status !== "BOARDED" && r.boarding_stop_id) pending.set(r.boarding_stop_id, (pending.get(r.boarding_stop_id) || 0) + 1);
  return {
    tripId: t.id,
    busNumber: Number(t.bus?.bus_number) || 0,
    capacity: Number(t.bus?.capacity) || 0,
    onboard: all.filter((r) => r.status === "BOARDED").length,
    pending: Array.from(pending.entries()).map(([stopId, count]) => ({ stopId, count })),
    aheadStops: ahead,
  };
}

async function managersOf(campusId: string | null): Promise<string[]> {
  let q = db.from("users").select("id").in("role", ["transport_manager", "transport_admin"]);
  if (campusId) q = q.eq("campus_id", campusId);
  const { data: users } = await q;
  return (users || []).map((u: any) => u.id);
}

async function crewOf(tripIds: string[]): Promise<string[]> {
  const { data: t } = await db.from("trips").select("driver_id, conductor_id").in("id", tripIds);
  const staff = (t || []).flatMap((x: any) => [x.driver_id, x.conductor_id]).filter(Boolean);
  if (!staff.length) return [];
  const { data: s } = await db.from("staff").select("user_id").in("id", staff);
  return (s || []).map((x: any) => x.user_id).filter(Boolean);
}

const TRIP_SELECT = "id, route_id, status, trip_date, shift_id, bus_id, shift:shifts(direction), bus:buses(bus_number, capacity), route:routes(campus_id, destination_campus_id, origin_campus_id)";

/** A bus on a running incoming run is at `stopId`. Proposes a merge when another bus is there too. */
export async function checkLiveMerge(tripId: string, stopId: string): Promise<string | null> {
  if (!isSafeId(tripId) || !isSafeId(stopId)) return null; // used in a PostgREST .or() filter
  const throttle = `fleet:mergecheck:${tripId}:${stopId}`;
  if (await cacheGet<string>(throttle)) return null;
  await cacheSet(throttle, "1", 60);
  if (!(await isMergeStop(stopId))) return null;
  const { data: me } = await db.from("trips").select(TRIP_SELECT).eq("id", tripId).maybeSingle();
  if (!me || me.status !== "IN_PROGRESS" || me.shift?.direction !== "HOME_TO_CAMPUS" || me.bus_id == null) return null;
  const { data: open } = await db.from("live_merges").select("id").eq("status", "PENDING").or(`from_trip.eq.${tripId},to_trip.eq.${tripId}`).limit(1);
  if (open?.length) return null;
  const { data: others } = await db
    .from("trips")
    .select(TRIP_SELECT)
    .eq("trip_date", me.trip_date)
    .eq("status", "IN_PROGRESS")
    .neq("id", tripId)
    .not("bus_id", "is", null);
  const { data: stop } = await db.from("stops").select("id, name, latitude, longitude, geofence_radius").eq("id", stopId).maybeSingle();
  if (!stop) return null;
  const mine = await liveRun(me, stopId);
  if (!mine) return null;
  for (const o of (others || []).filter((x: any) => x.shift?.direction === "HOME_TO_CAMPUS")) {
    const fix = await readBusFix(o.bus_id).catch(() => null);
    if (!fix || fix.ageSeconds > 120) continue;
    const here = stopAtPosition([{ id: stop.id, latitude: Number(stop.latitude), longitude: Number(stop.longitude), geofence_radius: stop.geofence_radius }], fix.latitude, fix.longitude, 0);
    if (here !== stop.id) continue;
    const theirs = await liveRun(o, stopId);
    if (!theirs) continue;
    const d = decideMerge(mine, theirs);
    if (!d) continue;
    const src = d.sourceTripId === me.id ? me : o;
    const tgt = d.sourceTripId === me.id ? o : me;
    const campus = me.route?.campus_id || me.route?.destination_campus_id || me.route?.origin_campus_id || null;
    const { data: row, error } = await db
      .from("live_merges")
      .insert({
        merge_date: me.trip_date,
        from_trip: src.id,
        to_trip: tgt.id,
        merge_stop_id: stop.id,
        merge_stop_name: stop.name,
        from_bus: String(src.bus?.bus_number ?? ""),
        to_bus: String(tgt.bus?.bus_number ?? ""),
        campus_id: campus,
        moving: d.moving,
        execute_at: new Date(Date.now() + UNDO_SECONDS * 1000).toISOString(),
      })
      .select("id")
      .single();
    if (error || !row) return null; // another reading already proposed it
    const msg = `Bus ${src.bus?.bus_number} riders (${d.moving}) move to Bus ${tgt.bus?.bus_number} at ${stop.name} in 2 minutes. Both buses hold at the stop.`;
    await notifyUsers(await crewOf([src.id, tgt.id]), { title: "Merging buses", message: msg, type: "BUS_CHANGE_CREW" });
    await notifyUsers(await managersOf(campus), { title: "Merging buses in 2 minutes", message: `${msg} Tap to undo.`, url: `/transport-admin/trips?day=${me.trip_date}`, type: "FLEET_MERGE" });
    await writeAudit(SYSTEM_ACTOR, { action: "LIVE_MERGE_PROPOSED", entity: "LiveMerge", entityId: row.id, newValue: { from: src.id, to: tgt.id, stop: stop.id, moving: d.moving } });
    return row.id;
  }
  return null;
}

/** Runs merges whose undo time is over. */
export async function executeDueMerges(): Promise<number> {
  const { data, error } = await db.from("live_merges").select("*").eq("status", "PENDING").lte("execute_at", new Date().toISOString()).limit(20);
  if (error || !data?.length) return 0;
  let n = 0;
  for (const m of data) {
    // Claim it (two callers at once: only one moves the riders).
    const { data: claimed } = await db.from("live_merges").update({ status: "DONE" }).eq("id", m.id).eq("status", "PENDING").select("id").maybeSingle();
    if (!claimed) continue;
    const { data: r, error: e } = await db.rpc("move_riders_between_runs", {
      p_from_trip: m.from_trip,
      p_to_trip: m.to_trip,
      p_close_source: "END",
      p_where: m.merge_stop_name,
      p_reason: "fewer riders today",
      p_actor: null,
    });
    if (e || !r?.ok) {
      await db.from("live_merges").update({ status: "FAILED", result: { error: e?.message || r?.error || "failed" } }).eq("id", m.id);
      await notifyUsers(await managersOf(m.campus_id), { title: "Bus merge not done", message: `Bus ${m.from_bus} could not move to Bus ${m.to_bus} at ${m.merge_stop_name}: ${r?.error || "error"}. Both buses carry on.`, type: "FLEET_MERGE" });
      continue;
    }
    // The bus taken off: home depot (no later run), standby at its depot until the later run's chart lock, or on
    // to campus when there is no time to go back (src/lib/fleet/freed-bus.ts). Falls back to "on to campus".
    const freed = await applyFreedBus(m);
    await db.from("live_merges").update({ result: { ...r, freed } }).eq("id", m.id);
    await notifyUsers(await managersOf(m.campus_id), {
      title: "Buses merged",
      message: `Bus ${m.from_bus} riders moved to Bus ${m.to_bus} at ${m.merge_stop_name}. ${freed.note}.`,
      url: `/transport-admin/trips?day=${m.merge_date}`,
      type: "FLEET_MERGE",
    });
    n++;
  }
  return n;
}

/** Undo a merge during its 2 minutes (manager, own campus). */
export async function undoLiveMerge(session: { userId: string; role: string } & Record<string, any>, id: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data: m } = await db.from("live_merges").select("*").eq("id", id).maybeSingle();
  if (!m) return { ok: false, status: 404, error: "Merge not found." };
  if (!scopeAllows(await getCampusScope(session), m.campus_id)) return { ok: false, status: 403, error: "That campus is not one of yours." };
  const { data: done } = await db.from("live_merges").update({ status: "UNDONE", decided_by: session.userId }).eq("id", id).eq("status", "PENDING").select("id").maybeSingle();
  if (!done) return { ok: false, status: 409, error: "Too late: the riders have already moved." };
  await notifyUsers(await crewOf([m.from_trip, m.to_trip]), { title: "Merge cancelled", message: `Bus ${m.from_bus} and Bus ${m.to_bus} both carry on from ${m.merge_stop_name}.`, type: "BUS_CHANGE_CREW" });
  await writeAudit(actorFromSession(session), { action: "LIVE_MERGE_UNDONE", entity: "LiveMerge", entityId: id });
  return { ok: true };
}

export async function listLiveMerges(who: { userId: string; role: string }, date = getTodayIST()) {
  const { data, error } = await db.from("live_merges").select("id, merge_stop_name, from_bus, to_bus, moving, status, execute_at, campus_id, created_at, result").eq("merge_date", date).order("created_at", { ascending: false });
  if (error) return [];
  const scope = await getCampusScope(who);
  // freed_note: where the bus taken off went ("Bus 12 → home depot (not needed today)"), set once the merge is done.
  return (data || [])
    .filter((m: any) => scopeAllows(scope, m.campus_id))
    .map(({ campus_id: _c, result, ...m }: any) => ({ ...m, freed_note: typeof result?.freed?.note === "string" ? result.freed.note : null }));
}

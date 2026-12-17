import { supabaseAdmin } from "@/lib/supabaseClient";
import { calculateDistanceKm } from "@/lib/utils";
import { endStopIndex, minutesOf, pickRunToStart, shiftEndMin, shouldEndRun, type RunWindow } from "./auto-run";
import { invalidateTripLive } from "./live-snapshot";

/**
 * Starts and ends today's runs from the bus recorders (server-only). Called by the minute poll
 * (pollMdvr) with every linked bus and whether its recorder is online (= engine on). Rules in ./auto-run.ts;
 * each start / end goes through rpc auto_run_trip (migration 20261221_auto_runs.sql), which re-checks the
 * status atomically and writes the audit log. Before the migration is applied this does nothing.
 */
const db = supabaseAdmin as any; // offline_since / started_by are not in database.types until regenerated

export interface BusSignal {
  busId: number;
  online: boolean;
}
export interface AutoRunResult {
  started: number;
  ended: number;
  errors: string[];
}

const nowIst = (ms: number) => new Date(ms + 5.5 * 3600_000);
const todayIst = (ms: number) => nowIst(ms).toISOString().slice(0, 10);
const minutesIst = (ms: number) => {
  const d = nowIst(ms);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

/** Start or end one run through the rpc. Returns whether it changed, or null when the migration is missing. */
export async function autoRunTrip(tripId: string, action: "START" | "END", source: "AUTO_LAGAAM" | "AUTO_BOARDING", reason: string): Promise<boolean | null> {
  const { data, error } = await db.rpc("auto_run_trip", { p_trip_id: tripId, p_action: action, p_source: source, p_reason: reason });
  if (error) {
    if (error.code === "PGRST202") return null;
    throw new Error(error.message);
  }
  const changed = Boolean(data?.changed);
  if (changed) await invalidateTripLive(tripId);
  return changed;
}

export async function autoRunTick(buses: BusSignal[], nowMs = Date.now()): Promise<AutoRunResult> {
  const out: AutoRunResult = { started: 0, ended: 0, errors: [] };
  if (!buses.length) return out;
  const busIds = buses.map((b) => b.busId);
  const nowIso = new Date(nowMs).toISOString();

  // Offline since: set when the recorder goes offline, cleared when it comes back.
  const { data: cfg, error: cfgErr } = await db
    .from("mdvr_device_config")
    .select("bus_id, offline_since, last_latitude, last_longitude")
    .in("bus_id", busIds);
  if (cfgErr) {
    if (cfgErr.code !== "42703") out.errors.push(`auto-run config: ${cfgErr.message}`);
    return out; // column missing = migration 20261221 not applied
  }
  const cfgBy = new Map<number, any>((cfg || []).map((c: any) => [Number(c.bus_id), c]));
  for (const b of buses) {
    const c = cfgBy.get(b.busId);
    if (!c) continue;
    if (b.online && c.offline_since) {
      await db.from("mdvr_device_config").update({ offline_since: null }).eq("bus_id", b.busId);
      c.offline_since = null;
    } else if (!b.online && !c.offline_since) {
      await db.from("mdvr_device_config").update({ offline_since: nowIso }).eq("bus_id", b.busId);
      c.offline_since = nowIso;
    }
  }

  const { data: trips, error: tErr } = await db
    .from("trips")
    .select("id, bus_id, route_id, status, started_at, departure_time, arrival_time, shifts(start_time, end_time, direction), routes(route_kind)")
    .in("bus_id", busIds)
    .eq("trip_date", todayIst(nowMs))
    .in("status", ["SCHEDULED", "DELAYED", "IN_PROGRESS"]);
  if (tErr) {
    out.errors.push(`auto-run trips: ${tErr.message}`);
    return out;
  }
  const nowMin = minutesIst(nowMs);
  const byBus = new Map<number, any[]>();
  for (const t of trips || []) byBus.set(Number(t.bus_id), [...(byBus.get(Number(t.bus_id)) || []), t]);
  const windowOf = (t: any): RunWindow => {
    const start = minutesOf(t.shifts?.start_time || t.departure_time);
    return { id: String(t.id), status: String(t.status), startMin: start, endMin: start == null ? null : shiftEndMin(start, t.shifts?.end_time || t.arrival_time) };
  };

  // Last stop of each running run's route (to end it when the engine goes off there).
  const runningRouteIds = Array.from(new Set((trips || []).filter((t: any) => t.status === "IN_PROGRESS" && t.route_id).map((t: any) => String(t.route_id))));
  const stopsByRoute = new Map<string, { lat: number; lng: number }[]>();
  if (runningRouteIds.length) {
    const { data: rs } = await db.from("route_stops").select("route_id, stop_order, stops(latitude, longitude)").in("route_id", runningRouteIds).order("stop_order");
    for (const r of rs || []) {
      if (r.stops?.latitude == null || r.stops?.longitude == null) continue;
      const k = String(r.route_id);
      stopsByRoute.set(k, [...(stopsByRoute.get(k) || []), { lat: Number(r.stops.latitude), lng: Number(r.stops.longitude) }]);
    }
  }

  for (const b of buses) {
    const runs = byBus.get(b.busId) || [];
    if (!runs.length) continue;
    const c = cfgBy.get(b.busId);
    try {
      // End first, so the next run of the day can start in the same minute.
      for (const t of runs.filter((r: any) => r.status === "IN_PROGRESS")) {
        const w = windowOf(t);
        const stops = stopsByRoute.get(String(t.route_id)) || [];
        const idx = endStopIndex(stops.length, t.shifts?.direction, t.routes?.route_kind);
        const last = idx >= 0 ? stops[idx] : null;
        const meters =
          last && c?.last_latitude != null && c?.last_longitude != null
            ? calculateDistanceKm(Number(c.last_latitude), Number(c.last_longitude), last.lat, last.lng) * 1000
            : null;
        const reason = shouldEndRun({
          startMin: w.startMin,
          endMin: w.endMin,
          startedAtMs: t.started_at ? new Date(t.started_at).getTime() : null,
          recorderOnline: b.online,
          offlineSinceMs: c?.offline_since ? new Date(c.offline_since).getTime() : null,
          metersToLastStop: meters,
          nowMs,
          nowMin,
        });
        if (!reason) continue;
        const text = reason === "ENGINE_OFF_AT_END" ? "Engine off at the last stop" : reason === "OFFLINE" ? "Recorder offline for 15 minutes" : "90 minutes after the shift";
        const changed = await autoRunTrip(String(t.id), "END", "AUTO_LAGAAM", text);
        if (changed === null) return out;
        if (changed) {
          out.ended++;
          t.status = "COMPLETED";
        }
      }
      if (!b.online) continue;
      const pick = pickRunToStart(runs.map(windowOf), nowMin);
      if (!pick) continue;
      const changed = await autoRunTrip(pick.id, "START", "AUTO_LAGAAM", "Bus recorder online in the run window");
      if (changed === null) return out;
      if (changed) out.started++;
    } catch (e) {
      out.errors.push(`auto-run ${b.busId}: ${(e as Error).message}`);
    }
  }
  return out;
}

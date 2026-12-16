import { db as typedDb } from "@/lib/supabaseClient";
import { cacheGet, cacheSet } from "@/lib/redis";
import { invalidateTripLive } from "@/lib/trips/live-snapshot";
import { loadAreas } from "./places";
import { areaKey, stepZones, MAX_ARRIVAL_ACCURACY_M, type GpsReading, type ZoneTrack } from "./zones";
import { stopAtPosition, type StopGeo } from "@/lib/gate/decision";
/**
 * Feeds one bus GPS reading into the area rules (Task 3) and records arrivals / departures in bus_zone_events
 * (migration 20270103). Per-bus state in Redis `fleet:zones:<busId>` (24 h). Server-only; never throws.
 */
const db = typedDb as any;
const stateKey = (busId: number) => `fleet:zones:${busId}`;

export async function trackBusZones(busIdRaw: string | number, r: GpsReading, tripId?: string | null): Promise<number> {
  const busId = Number(String(busIdRaw).replace(/[^0-9]/g, ""));
  if (!Number.isFinite(busId) || busId <= 0) return 0;
  try {
    const areas = (await loadAreas()).map((a) => ({ ...a, key: areaKey(a) }));
    const prev = (await cacheGet<Record<string, ZoneTrack>>(stateKey(busId))) || {};
    const { tracks, events } = stepZones(prev, areas, r);
    await cacheSet(stateKey(busId), tracks, 24 * 3600);
    for (const e of events) {
      if (e.event.type === "ENTER") {
        const { error } = await db.from("bus_zone_events").insert({
          bus_id: busId,
          area_kind: e.area.kind,
          area_id: e.area.id,
          campus_id: e.area.campusId,
          trip_id: tripId || null,
          entered_at: new Date(e.event.at).toISOString(),
        });
        if (error && error.code !== "23505") console.warn("[zones] enter:", error.code || error.message); // 23505: already open
        // The bus reached a place of its day plan (fleet plan Task 6).
        const place = e.area.kind === "REST_DEPOT" ? `depot:${e.area.id}` : `campus:${e.area.campusId || e.area.id}`;
        const { markStepReached } = await import("./readiness-watch");
        await markStepReached(busId, place, e.event.at).catch(() => undefined);
      } else {
        await db
          .from("bus_zone_events")
          .update({ left_at: new Date(e.event.at).toISOString() })
          .eq("bus_id", busId)
          .eq("area_kind", e.area.kind)
          .eq("area_id", e.area.id)
          .is("left_at", null)
          .then(() => null, () => null);
      }
    }
    if (tripId) await advanceStopFromGps(tripId, r).catch(() => undefined);
    // Merges whose 2-minute undo is over (at most every 20 s from GPS; the 5-minute cron also runs them).
    if (!(await cacheGet<string>("fleet:mergeexec"))) {
      await cacheSet("fleet:mergeexec", "1", 20);
      const { executeDueMerges } = await import("./live-merge-server");
      await executeDueMerges().catch(() => 0);
    }
    return events.length;
  } catch (e) {
    console.warn("[zones]", (e as Error).message);
    return 0;
  }
}

/** Where each bus is now: open visits (one per bus; campus areas count as the campus). */
export async function busesInsideNow(): Promise<{ busId: number; kind: string; areaId: string; campusId: string | null; since: string }[]> {
  const { data, error } = await db.from("bus_zone_events").select("bus_id, area_kind, area_id, campus_id, entered_at").is("left_at", null);
  if (error) return [];
  return (data || []).map((x: any) => ({ busId: Number(x.bus_id), kind: x.area_kind, areaId: x.area_id, campusId: x.campus_id, since: x.entered_at }));
}

/**
 * Incoming run (fleet plan Task 8): when GPS shows the bus inside a later stop's area, the run moves on to that
 * stop (forward only). The trip trigger then marks riders of the passed stops who did not board ABSENT
 * (mark_missed_riders, migration 20270106). The crew's own "next stop" tap does the same.
 */
async function advanceStopFromGps(tripId: string, r: GpsReading) {
  if ((Number(r.accuracyM) || 0) > MAX_ARRIVAL_ACCURACY_M) return;
  const key = `fleet:tripstops:${tripId}`;
  let info = await cacheGet<{ direction: string | null; stops: StopGeo[] }>(key);
  if (!info) {
    const { data: t } = await db.from("trips").select("route_id, shift:shifts(direction)").eq("id", tripId).maybeSingle();
    if (!t?.route_id) return;
    const { data: rs } = await db.from("route_stops").select("stop_order, stops(id, latitude, longitude, geofence_radius)").eq("route_id", t.route_id).order("stop_order");
    info = { direction: t.shift?.direction ?? null, stops: (rs || []).map((x: any) => x.stops).filter(Boolean).map((s: any) => ({ id: s.id, latitude: Number(s.latitude), longitude: Number(s.longitude), geofence_radius: s.geofence_radius })) };
    await cacheSet(key, info, 600);
  }
  if (info.direction !== "HOME_TO_CAMPUS" || !info.stops.length) return;
  const at = stopAtPosition(info.stops, r.latitude, r.longitude, Number(r.accuracyM) || 0);
  if (!at) return;
  // At a merge stop: maybe another bus there can take this one's riders (fleet plan Task 9).
  const { checkLiveMerge } = await import("./live-merge-server");
  await checkLiveMerge(tripId, at).catch(() => null);
  const idx = info.stops.findIndex((s) => s.id === at);
  if (idx <= 0) return;
  await db.from("trips").update({ current_stop_index: idx }).eq("id", tripId).eq("status", "IN_PROGRESS").lt("current_stop_index", idx);
  await invalidateTripLive(tripId);
}

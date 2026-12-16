import { db as typedDb } from "@/lib/supabaseClient";
import { cacheGet, cacheSet } from "@/lib/redis";
import { loadAreas } from "./places";
import { areaKey, stepZones, type GpsReading, type ZoneTrack } from "./zones";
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
    if (!areas.length) return 0;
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

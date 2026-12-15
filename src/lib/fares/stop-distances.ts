import { db } from "@/lib/supabaseClient";
import { getRoute, type Coordinate } from "@/lib/road-distance";
import { calculateHaversineDistanceKm } from "@/lib/eta-calculator";
import { stopDistancesToCampus } from "@/lib/fares/fare";

/**
 * Fills route_stops.distance_to_campus_m for one route: the road distance from each stop to the route's
 * campus, following the route's stops in order (per-trip fares use it). Server-only.
 * Only road data is saved; a straight-line estimate would undercharge, so the old values stay instead.
 */
export type StopDistanceResult = { ok: true; stops: number } | { ok: false; error: string };

export async function computeRouteStopDistances(routeId: string): Promise<StopDistanceResult> {
  const anyDb = db as any; // distance_to_campus_m arrives with migration 20261220 (types not regenerated yet)
  const { data: route } = await db.from("routes").select("id, campus_id, destination_campus_id, origin_campus_id").eq("id", routeId).maybeSingle();
  if (!route) return { ok: false, error: "Route not found." };
  const campusId = route.campus_id || route.destination_campus_id || route.origin_campus_id;
  if (!campusId) return { ok: false, error: "The route has no campus." };

  const [{ data: campus }, { data: rows }] = await Promise.all([
    db.from("campuses").select("latitude, longitude").eq("id", campusId).maybeSingle(),
    db.from("route_stops").select("id, route_id, stop_id, stop_order, stops(latitude, longitude, name)").eq("route_id", routeId).order("stop_order"),
  ]);
  if (campus?.latitude == null || campus?.longitude == null) return { ok: false, error: "The campus has no map position." };
  const list = (rows || []) as Array<{ id: string; route_id: string; stop_id: string; stop_order: number; stops: { latitude: number | null; longitude: number | null; name: string | null } | null }>;
  if (list.length === 0) return { ok: true, stops: 0 };
  const missing = list.find((r) => r.stops?.latitude == null || r.stops?.longitude == null);
  if (missing) return { ok: false, error: `Stop ${missing.stops?.name || missing.stop_id} has no map position.` };

  const campusPt: Coordinate = { latitude: Number(campus.latitude), longitude: Number(campus.longitude) };
  const stopPts: Coordinate[] = list.map((r) => ({ latitude: Number(r.stops!.latitude), longitude: Number(r.stops!.longitude) }));
  // The campus end is the end of the stop list nearer to campus (works for both directions).
  const km = (a: Coordinate) => calculateHaversineDistanceKm(a.latitude, a.longitude, campusPt.latitude, campusPt.longitude);
  const campusAtEnd = km(stopPts[stopPts.length - 1]) <= km(stopPts[0]);
  const waypoints = campusAtEnd ? [...stopPts, campusPt] : [campusPt, ...stopPts];

  let legs: number[];
  try {
    const result = await getRoute(waypoints);
    if (!result.isRoadData || result.isDegradedFallback) return { ok: false, error: "The road map service is not available. Try again later." };
    legs = result.legDistancesKm;
  } catch (e) {
    console.error("[fares] route distance failed:", e instanceof Error ? e.message : e);
    return { ok: false, error: "The road map service is not available. Try again later." };
  }
  if (legs.length !== list.length) return { ok: false, error: "The road map service gave an incomplete route." };

  const meters = stopDistancesToCampus(legs, list.length, campusAtEnd);
  // Never save a broken number (it would be stored as null and look like success).
  if (meters.some((m) => !Number.isFinite(m) || m < 0)) return { ok: false, error: "The road map service gave an incomplete route." };
  // One statement, so the route's stops are updated together.
  const { error } = await anyDb
    .from("route_stops")
    .upsert(list.map((r, i) => ({ id: r.id, route_id: r.route_id, stop_id: r.stop_id, stop_order: r.stop_order, distance_to_campus_m: meters[i] })), { onConflict: "id" });
  if (error) {
    if (error.code === "42703") return { ok: false, error: "Fares need the 20261220 database update." };
    console.error("[fares] save stop distances:", error.message);
    return { ok: false, error: "Could not save the stop distances." };
  }
  return { ok: true, stops: list.length };
}

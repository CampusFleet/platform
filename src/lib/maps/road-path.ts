/**
 * Road geometry and coordinate helpers shared by the map controllers (no map library inside).
 * Road paths come from our server (/api/geo/directions); its response shape is
 * { success, coordinates: [lat, lng][], distanceMeters?, durationSeconds?, provider? }.
 */
import type { MapCoordinates } from "./BaseMapController";
import type { LatLngTuple } from "./maplibre";

export type { LatLngTuple };

export function validCoords<T extends { latitude?: number | string | null; longitude?: number | string | null }>(c: T | null | undefined): c is T & MapCoordinates {
  return Boolean(c) && c!.latitude != null && c!.longitude != null && Number.isFinite(Number(c!.latitude)) && Number.isFinite(Number(c!.longitude));
}

export function midpoint(path: LatLngTuple[]): LatLngTuple {
  return path[Math.floor(path.length / 2)] || path[0];
}

export const straightMeters = (a: MapCoordinates, b: MapCoordinates) =>
  Math.round(Math.hypot((a.latitude - b.latitude) * 111000, (a.longitude - b.longitude) * 96000));

/** Road geometry from /api/geo/directions. Cached per mode + coordinates for the page's lifetime. */
const roadCache = new Map<string, { points: LatLngTuple[]; distanceMeters?: number; durationSeconds?: number }>();
export async function fetchRoad(mode: "walk" | "drive", coords: LatLngTuple[], signal?: AbortSignal) {
  const key = `${mode}:${coords.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(";")}`;
  const hit = roadCache.get(key);
  if (hit) return hit;
  const res = await fetch(`/api/geo/directions?mode=${mode}&coords=${encodeURIComponent(key.slice(mode.length + 1))}`, { signal });
  const data = await res.json();
  if (!data?.success || !Array.isArray(data.coordinates) || data.coordinates.length < 2) return null;
  const value = { points: data.coordinates as LatLngTuple[], distanceMeters: data.distanceMeters, durationSeconds: data.durationSeconds };
  roadCache.set(key, value);
  return value;
}

/** Ordered stop coordinates of a route (route.stops[] may carry the stop or only its id). */
export function routeStopsOrdered(route: { stops?: any[] } | null | undefined, catalog: { id: string; latitude: number; longitude: number; name?: string }[]) {
  const out: { id: string; name: string; latitude: number; longitude: number }[] = [];
  for (const rs of route?.stops || []) {
    const s = rs.stop || catalog.find((x) => x.id === (rs.stopId || rs.stop_id));
    if (s && validCoords(s)) out.push({ id: s.id, name: s.name || "Stop", latitude: Number(s.latitude), longitude: Number(s.longitude) });
  }
  return out;
}

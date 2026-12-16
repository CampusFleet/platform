/**
 * Fleet places as areas (Task 2 of the fleet plan), safe for the browser and the server. Pure (tested in
 * src/test/fleet-areas.test.ts).
 *
 * A place is a circle (centre + radius) or a GeoJSON polygon drawn around it. A bus is inside when the GPS
 * point is in the polygon / circle, widened by the reading's accuracy (up to +50 m), so GPS error (often
 * 20–50 m) does not hide a parked bus. Minimum sizes follow Android's geofencing guidance (100–150 m):
 * stop 100 m, rest depot 150 m, campus gate 200 m, campus parking 100 m.
 */
export type AreaKind = "STOP" | "REST_DEPOT" | "CAMPUS_GATE" | "CAMPUS_PARKING";

export const MIN_RADIUS_M: Record<AreaKind, number> = { STOP: 100, REST_DEPOT: 150, CAMPUS_GATE: 200, CAMPUS_PARKING: 100 };
export const DEFAULT_RADIUS_M: Record<AreaKind, number> = { STOP: 100, REST_DEPOT: 200, CAMPUS_GATE: 300, CAMPUS_PARKING: 150 };
/** GPS accuracy added to an area, at most this much. */
export const MAX_ACCURACY_MARGIN_M = 50;

export interface GeoPolygon {
  type: "Polygon";
  /** [ring][point][lng, lat] as in GeoJSON; only the outer ring is used. */
  coordinates: number[][][];
}

export interface FleetArea {
  kind: AreaKind;
  /** campus id, rest zone id or stop id. */
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  polygon: GeoPolygon | null;
  /** Buses it holds (campus parking: parking_bays; depot: fleet_capacity). */
  capacity: number | null;
  /** The campus it belongs to (campus areas and depots). */
  campusId: string | null;
}

/** Radius with the minimum for the kind applied; missing or bad values get the default. */
export function effectiveRadius(kind: AreaKind, stored: unknown): number {
  const n = Number(stored);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_RADIUS_M[kind];
  return Math.max(MIN_RADIUS_M[kind], Math.round(n));
}

export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** A usable GeoJSON polygon (3+ points, finite, closed or not), else null. */
export function cleanPolygon(v: unknown): GeoPolygon | null {
  const p = v as GeoPolygon | null;
  if (!p || p.type !== "Polygon" || !Array.isArray(p.coordinates) || !Array.isArray(p.coordinates[0])) return null;
  const ring = p.coordinates[0].filter(
    (pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]) && Math.abs(pt[1]) <= 90 && Math.abs(pt[0]) <= 180
  );
  const open = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
  if (open.length < 3 || open.length > 200) return null;
  return { type: "Polygon", coordinates: [[...open.map((pt) => [pt[0], pt[1]]), [open[0][0], open[0][1]]]] };
}

/** Ray casting on the outer ring (lng = x, lat = y). */
export function pointInPolygon(poly: GeoPolygon, lat: number, lng: number): boolean {
  const ring = poly.coordinates[0];
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Shortest distance from a point to the polygon's edge, in metres (local flat approximation). */
export function distanceToPolygonEdge(poly: GeoPolygon, lat: number, lng: number): number {
  const ring = poly.coordinates[0];
  const mPerDegLat = 111_320;
  const mPerDegLng = 111_320 * Math.cos((lat * Math.PI) / 180);
  let best = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = (ring[i][0] - lng) * mPerDegLng, ay = (ring[i][1] - lat) * mPerDegLat;
    const bx = (ring[i + 1][0] - lng) * mPerDegLng, by = (ring[i + 1][1] - lat) * mPerDegLat;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/**
 * How far outside the area the point is, in metres (0 or less = inside). The area is widened by `marginM`
 * (GPS accuracy, capped, plus any extra buffer such as the leave buffer).
 */
export function outsideBy(area: Pick<FleetArea, "latitude" | "longitude" | "radiusM" | "polygon">, lat: number, lng: number, marginM = 0): number {
  if (area.polygon) {
    if (pointInPolygon(area.polygon, lat, lng)) return -1;
    return distanceToPolygonEdge(area.polygon, lat, lng) - marginM;
  }
  return distanceMeters(lat, lng, area.latitude, area.longitude) - (area.radiusM + marginM);
}

export function isInside(area: Pick<FleetArea, "latitude" | "longitude" | "radiusM" | "polygon">, lat: number, lng: number, accuracyM = 0, extraM = 0): boolean {
  const margin = Math.min(MAX_ACCURACY_MARGIN_M, Math.max(0, Number(accuracyM) || 0)) + extraM;
  return outsideBy(area, lat, lng, margin) <= 0;
}

/** Areas from database rows (campuses, rest_zones). Rows without a position are skipped. */
export function areasFromRows(rows: { campuses?: any[]; restZones?: any[] }): FleetArea[] {
  const out: FleetArea[] = [];
  for (const c of rows.campuses || []) {
    if (Number.isFinite(Number(c.latitude)) && Number.isFinite(Number(c.longitude)) && c.latitude != null) {
      out.push({
        kind: "CAMPUS_GATE",
        id: c.id,
        name: c.name || "Campus",
        latitude: Number(c.latitude),
        longitude: Number(c.longitude),
        radiusM: effectiveRadius("CAMPUS_GATE", c.geofence_radius),
        polygon: cleanPolygon(c.geofence),
        capacity: null,
        campusId: c.id,
      });
    }
    if (c.parking_latitude != null && c.parking_longitude != null) {
      out.push({
        kind: "CAMPUS_PARKING",
        id: c.id,
        name: `${c.name || "Campus"} parking`,
        latitude: Number(c.parking_latitude),
        longitude: Number(c.parking_longitude),
        radiusM: effectiveRadius("CAMPUS_PARKING", c.parking_radius_m),
        polygon: cleanPolygon(c.parking_geofence),
        capacity: c.parking_bays != null ? Number(c.parking_bays) : null,
        campusId: c.id,
      });
    }
  }
  for (const z of rows.restZones || []) {
    if (z.is_active === false || z.latitude == null || z.longitude == null) continue;
    out.push({
      kind: "REST_DEPOT",
      id: z.id,
      name: z.name || "Rest depot",
      latitude: Number(z.latitude),
      longitude: Number(z.longitude),
      radiusM: effectiveRadius("REST_DEPOT", z.geofence_radius),
      polygon: cleanPolygon(z.geofence),
      capacity: z.fleet_capacity != null ? Number(z.fleet_capacity) : null,
      campusId: z.campus_id || null,
    });
  }
  return out;
}

/** "At campus" covers both campus areas (gate and parking). */
export function placeKey(a: Pick<FleetArea, "kind" | "id">): string {
  return a.kind === "REST_DEPOT" ? `depot:${a.id}` : a.kind === "STOP" ? `stop:${a.id}` : `campus:${a.id}`;
}

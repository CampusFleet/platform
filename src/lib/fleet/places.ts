import { z } from "zod";
import { db as typedDb } from "@/lib/supabaseClient";
import { cacheDel, cacheGet, cacheSet } from "@/lib/redis";
import { getRoute } from "@/lib/road-distance";
import { getCampusScope, scopeAllows } from "@/lib/security/campus-scope";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { areasFromRows, cleanPolygon, effectiveRadius, type FleetArea } from "./areas";
/**
 * Fleet places (Task 2), server-only: campus gate and parking areas, rest depots, and empty-drive times between a
 * campus and its depots (Google road data, saved in depot_drive_times; migration 20270102).
 */
const db = typedDb as any;
const AREAS_KEY = "fleet:areas:v1";

/** Every area (cached 5 min; cleared when one is edited). */
export async function loadAreas(): Promise<FleetArea[]> {
  const cached = await cacheGet<FleetArea[]>(AREAS_KEY);
  if (cached) return cached;
  const [c, z] = await Promise.all([
    db.from("campuses").select("id, name, latitude, longitude, geofence_radius, geofence, parking_latitude, parking_longitude, parking_radius_m, parking_geofence, parking_bays"),
    db.from("rest_zones").select("id, name, latitude, longitude, geofence_radius, geofence, fleet_capacity, campus_id, is_active"),
  ]);
  if (c.error || z.error) return areasFromRows({ campuses: [], restZones: [] }); // before migration 20270102
  const areas = areasFromRows({ campuses: c.data || [], restZones: z.data || [] });
  await cacheSet(AREAS_KEY, areas, 300);
  return areas;
}

export interface DriveTime {
  campusId: string;
  restZoneId: string;
  distanceM: number;
  durationMin: number;
  updatedAt: string;
}

export interface CampusPlaces {
  campus: {
    id: string;
    name: string;
    gate: { latitude: number | null; longitude: number | null; radiusM: number; hasPolygon: boolean };
    parking: { latitude: number | null; longitude: number | null; radiusM: number; capacity: number | null; hasPolygon: boolean };
  };
  depots: { id: string; name: string; code: string; latitude: number; longitude: number; radiusM: number; capacity: number | null; hasPolygon: boolean; routes: number; homeBuses: number; drive: DriveTime | null }[];
}

type Who = { userId: string; role: string };

/** Campuses the caller works on, with their areas, depots and drive times. */
export async function getCampusPlaces(who: Who): Promise<CampusPlaces[] | null> {
  const scope = await getCampusScope(who);
  const [c, z, r, b, d] = await Promise.all([
    db.from("campuses").select("id, name, latitude, longitude, geofence_radius, geofence, parking_latitude, parking_longitude, parking_radius_m, parking_geofence, parking_bays").order("name"),
    db.from("rest_zones").select("id, name, code, latitude, longitude, geofence_radius, geofence, fleet_capacity, campus_id, is_active").order("name"),
    db.from("routes").select("id, rest_zone_id").eq("is_active", true),
    db.from("buses").select("id, home_rest_zone_id"),
    db.from("depot_drive_times").select("campus_id, rest_zone_id, distance_m, duration_min, updated_at"),
  ]);
  if (c.error || z.error || r.error || b.error || d.error) return null; // migration 20270102 not applied
  const routesPer = new Map<string, number>();
  for (const x of r.data || []) if (x.rest_zone_id) routesPer.set(x.rest_zone_id, (routesPer.get(x.rest_zone_id) || 0) + 1);
  const busesPer = new Map<string, number>();
  for (const x of b.data || []) if (x.home_rest_zone_id) busesPer.set(x.home_rest_zone_id, (busesPer.get(x.home_rest_zone_id) || 0) + 1);
  const drive = new Map<string, DriveTime>();
  for (const x of d.data || []) drive.set(`${x.campus_id}|${x.rest_zone_id}`, { campusId: x.campus_id, restZoneId: x.rest_zone_id, distanceM: x.distance_m, durationMin: x.duration_min, updatedAt: x.updated_at });
  return (c.data || [])
    .filter((x: any) => scopeAllows(scope, x.id))
    .map((x: any) => ({
      campus: {
        id: x.id,
        name: x.name || "Campus",
        gate: { latitude: x.latitude ?? null, longitude: x.longitude ?? null, radiusM: effectiveRadius("CAMPUS_GATE", x.geofence_radius), hasPolygon: Boolean(cleanPolygon(x.geofence)) },
        parking: {
          latitude: x.parking_latitude ?? null,
          longitude: x.parking_longitude ?? null,
          radiusM: effectiveRadius("CAMPUS_PARKING", x.parking_radius_m),
          capacity: x.parking_bays ?? null,
          hasPolygon: Boolean(cleanPolygon(x.parking_geofence)),
        },
      },
      depots: (z.data || [])
        .filter((dz: any) => dz.campus_id === x.id && dz.is_active !== false)
        .map((dz: any) => ({
          id: dz.id,
          name: dz.name,
          code: dz.code,
          latitude: Number(dz.latitude),
          longitude: Number(dz.longitude),
          radiusM: effectiveRadius("REST_DEPOT", dz.geofence_radius),
          capacity: dz.fleet_capacity ?? null,
          hasPolygon: Boolean(cleanPolygon(dz.geofence)),
          routes: routesPer.get(dz.id) || 0,
          homeBuses: busesPer.get(dz.id) || 0,
          drive: drive.get(`${x.id}|${dz.id}`) || null,
        })),
    }));
}

const Polygon = z.object({ type: z.literal("Polygon"), coordinates: z.array(z.array(z.array(z.number()).min(2).max(3)).min(3).max(201)).min(1).max(1) });
export const placesUpdate = z.discriminatedUnion("target", [
  z.object({
    target: z.literal("CAMPUS"),
    campusId: z.string().min(1).max(64),
    gateRadiusM: z.number().int().min(50).max(5000).optional(),
    gatePolygon: Polygon.nullable().optional(),
    parking: z
      .object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        radiusM: z.number().int().min(30).max(5000),
        capacity: z.number().int().min(0).max(1000),
        polygon: Polygon.nullable().optional(),
      })
      .nullable()
      .optional(),
  }),
  z.object({
    target: z.literal("DEPOT"),
    restZoneId: z.string().min(1).max(64),
    radiusM: z.number().int().min(30).max(5000).optional(),
    capacity: z.number().int().min(0).max(1000).optional(),
    polygon: Polygon.nullable().optional(),
  }),
]);
export type PlacesUpdate = z.infer<typeof placesUpdate>;

/** Save a campus or depot area. Only on the caller's own campuses. */
export async function updatePlaces(session: Who & Record<string, any>, u: PlacesUpdate): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const scope = await getCampusScope(session);
  if (u.target === "CAMPUS") {
    if (!scopeAllows(scope, u.campusId)) return { ok: false, status: 403, error: "That campus is not one of yours." };
    const patch: Record<string, unknown> = {};
    if (u.gateRadiusM !== undefined) patch.geofence_radius = u.gateRadiusM;
    if (u.gatePolygon !== undefined) patch.geofence = u.gatePolygon ? cleanPolygon(u.gatePolygon) : null;
    if (u.parking === null) Object.assign(patch, { parking_latitude: null, parking_longitude: null, parking_radius_m: null, parking_geofence: null });
    if (u.parking) {
      Object.assign(patch, {
        parking_latitude: u.parking.latitude,
        parking_longitude: u.parking.longitude,
        parking_radius_m: u.parking.radiusM,
        parking_bays: u.parking.capacity,
        ...(u.parking.polygon !== undefined ? { parking_geofence: u.parking.polygon ? cleanPolygon(u.parking.polygon) : null } : {}),
      });
    }
    const { error } = await db.from("campuses").update(patch).eq("id", u.campusId);
    if (error) return { ok: false, status: 500, error: error.code === "42703" ? "Areas need the 20270102 database update." : "Could not save the area." };
    await writeAudit(actorFromSession(session), { action: "FLEET_AREA_SET", entity: "Campus", entityId: u.campusId, newValue: patch });
  } else {
    const { data: zr } = await db.from("rest_zones").select("campus_id").eq("id", u.restZoneId).maybeSingle();
    if (!zr) return { ok: false, status: 404, error: "Depot not found." };
    if (!scopeAllows(scope, zr.campus_id)) return { ok: false, status: 403, error: "That depot is not on one of your campuses." };
    const patch: Record<string, unknown> = {};
    if (u.radiusM !== undefined) patch.geofence_radius = u.radiusM;
    if (u.capacity !== undefined) patch.fleet_capacity = u.capacity;
    if (u.polygon !== undefined) patch.geofence = u.polygon ? cleanPolygon(u.polygon) : null;
    const { error } = await db.from("rest_zones").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", u.restZoneId);
    if (error) return { ok: false, status: 500, error: error.code === "42703" ? "Areas need the 20270102 database update." : "Could not save the area." };
    await writeAudit(actorFromSession(session), { action: "FLEET_AREA_SET", entity: "RestZone", entityId: u.restZoneId, newValue: patch });
  }
  await cacheDel(AREAS_KEY).catch(() => false);
  return { ok: true };
}

/**
 * Empty-drive time and distance between the campus and each of its depots, both ways averaged, from Google
 * road data. A depot without road data keeps its old value (a straight-line guess would plan buses too early).
 */
export async function computeDriveTimes(session: Who & Record<string, any>, campusId: string): Promise<{ ok: true; done: number; failed: string[] } | { ok: false; status: number; error: string }> {
  const scope = await getCampusScope(session);
  if (!scopeAllows(scope, campusId)) return { ok: false, status: 403, error: "That campus is not one of yours." };
  const [{ data: campus }, { data: depots }] = await Promise.all([
    db.from("campuses").select("id, latitude, longitude, parking_latitude, parking_longitude").eq("id", campusId).maybeSingle(),
    db.from("rest_zones").select("id, name, latitude, longitude").eq("campus_id", campusId).neq("is_active", false),
  ]);
  if (!campus || campus.latitude == null) return { ok: false, status: 409, error: "The campus has no map position." };
  // Buses wait in the parking area when there is one.
  const from = { latitude: Number(campus.parking_latitude ?? campus.latitude), longitude: Number(campus.parking_longitude ?? campus.longitude) };
  const failed: string[] = [];
  let done = 0;
  for (const d of depots || []) {
    const to = { latitude: Number(d.latitude), longitude: Number(d.longitude) };
    try {
      const [a, b] = await Promise.all([getRoute([from, to]), getRoute([to, from])]);
      if (!a.isRoadData || a.isDegradedFallback || !b.isRoadData || b.isDegradedFallback) {
        failed.push(`${d.name}: the road map service is not available`);
        continue;
      }
      const distanceM = Math.round(((a.totalDistanceKm + b.totalDistanceKm) / 2) * 1000);
      const durationMin = Math.ceil((a.totalDurationMins + b.totalDurationMins) / 2);
      const { error } = await db
        .from("depot_drive_times")
        .upsert({ campus_id: campusId, rest_zone_id: d.id, distance_m: distanceM, duration_min: durationMin, source: "google", updated_at: new Date().toISOString() }, { onConflict: "campus_id,rest_zone_id" });
      if (error) failed.push(`${d.name}: could not save`);
      else done++;
    } catch {
      failed.push(`${d.name}: the road map service is not available`);
    }
  }
  await writeAudit(actorFromSession(session), { action: "DEPOT_DRIVE_TIMES_SET", entity: "Campus", entityId: campusId, newValue: { done, failed } });
  return { ok: true, done, failed };
}

/** Saved drive times (campus|depot → minutes) for the planner. */
export async function loadDriveTimes(): Promise<Map<string, number>> {
  const { data, error } = await db.from("depot_drive_times").select("campus_id, rest_zone_id, duration_min");
  const m = new Map<string, number>();
  if (error) return m;
  for (const r of data || []) m.set(`${r.campus_id}|${r.rest_zone_id}`, Number(r.duration_min));
  return m;
}

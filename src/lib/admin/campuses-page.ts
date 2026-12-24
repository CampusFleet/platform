import { supabaseAdmin } from "@/lib/supabaseClient";
import { getCampusScope } from "@/lib/security/campus-scope";
import type { Campus, TransitZone, Stop } from "@/lib/types";

/**
 * Data for /super-admin/campuses (every campus) and /admin/zones
 * (only the administrator's campus, with its fee zones and stops).
 */
export async function loadCampusesPage(session: { userId: string; role: string }): Promise<{ campuses: Campus[]; transitZones: TransitZone[]; stops: Stop[] }> {
  let campuses: Campus[] = [];
  let transitZones: TransitZone[] = [];
  let stops: Stop[] = [];

  try {
    const [campusRes, zoneRes, stopRes] = await Promise.all([
      supabaseAdmin
        .from("campuses")
        .select("*")
        .order("name", { ascending: true }),
      supabaseAdmin
        .from("transit_zones")
        .select("*, campuses(name, code)")
        .order("created_at", { ascending: true }),
      supabaseAdmin
        .from("stops")
        .select("*")
        .order("name", { ascending: true }),
    ]);

    if (campusRes.data) {
      campuses = campusRes.data.map((c: any) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        address: c.address,
        city: c.city,
        latitude: Number(c.latitude),
        longitude: Number(c.longitude),
        geofenceRadiusMeters: Number(c.geofence_radius) || 200,
      }));
    }

    if (zoneRes.data) {
      transitZones = zoneRes.data.map((z: any) => ({
        id: z.id,
        campusId: z.campus_id,
        campusName: z.campuses?.name,
        code: z.code,
        name: z.name,
        corridorDescription: z.corridor_description || "",
        semesterFee: Number(z.semester_fee) || 0,
        installmentsAllowed: Number(z.installments_allowed) || 3,
        perTripFarePaise: z.per_trip_fare_paise != null && Number(z.per_trip_fare_paise) > 0 ? Number(z.per_trip_fare_paise) : null,
        isActive: z.is_active ?? true,
        createdAt: z.created_at,
        updatedAt: z.updated_at,
      }));
    }

    if (stopRes.data) {
      stops = stopRes.data.map((s: any) => ({
        id: s.id,
        name: s.name,
        code: s.code,
        latitude: Number(s.latitude),
        longitude: Number(s.longitude),
        landmark: s.landmark,
        geofenceRadiusMeters: s.geofence_radius || 80,
        campusId: s.campus_id,
        isBusMergeStop: Boolean(s.is_bus_merge_stop),
        zoneCode: s.zone_code,
      }));
    }
  } catch (err) {
    console.error("Failed to query campuses/zones:", err);
  }

  const scope = await getCampusScope(session);
  if (!scope.all) {
    const mine = new Set(scope.campusIds);
    campuses = campuses.filter((c) => mine.has(c.id));
    transitZones = transitZones.filter((z) => z.campusId && mine.has(z.campusId));
    stops = stops.filter((st) => !st.campusId || mine.has(st.campusId));
  }
  return { campuses, transitZones, stops };
}

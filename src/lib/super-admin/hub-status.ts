import { db } from "@/lib/supabaseClient";
/** Trip statuses that still need attention: same set as the mobile super admin home. */
export const UPCOMING_TRIP_STATUSES = ["SCHEDULED", "DELAYED", "IN_PROGRESS"] as const;
export interface HubCampus {
  id: string;
  name: string;
}
/**
 * What the /super-admin hub shows above its modules. Each figure is `null` when its query failed,
 * so the page shows "Not loaded" instead of a made-up number.
 */
export interface SuperAdminHubStatus {
  campusCount: number | null;
  upcomingTrips: number | null;
  /** Campuses with no user whose role is `admin` (same rule as `listDirectoryContext` gaps). */
  campusesWithoutAdmin: HubCampus[] | null;
}
/** Campuses that no administrator is assigned to. */
export function campusesWithoutAdmin(campuses: HubCampus[], adminCampusIds: Array<string | null>): HubCampus[] {
  const covered = new Set(adminCampusIds.filter((id): id is string => Boolean(id)));
  return campuses.filter((c) => !covered.has(c.id));
}
/** Three small reads for the super admin hub. Server-only; the caller must already be a super admin. */
export async function loadSuperAdminHubStatus(): Promise<SuperAdminHubStatus> {
  const [campusRes, adminRes, tripRes] = await Promise.all([
    db.from("campuses").select("id, name").order("name", { ascending: true }),
    db.from("users").select("campus_id").eq("role", "admin"),
    db
      .from("trips")
      .select("id", { count: "exact", head: true })
      .eq("trip_kind", "INTER_CAMPUS")
      .in("status", [...UPCOMING_TRIP_STATUSES]),
  ]);
  const campuses = campusRes.error ? null : (campusRes.data ?? []).map((c) => ({ id: c.id, name: c.name || c.id }));
  return {
    campusCount: campuses ? campuses.length : null,
    upcomingTrips: tripRes.error ? null : tripRes.count ?? 0,
    campusesWithoutAdmin:
      campuses && !adminRes.error ? campusesWithoutAdmin(campuses, (adminRes.data ?? []).map((u) => u.campus_id)) : null,
  };
}

import { db as typedDb } from "@/lib/supabaseClient";
import { CUTOFF_WARNING, cutoffAdvice, longestDepotDriveMinutes, recommendedCutoffMinutes } from "./cutoff-advice";
/**
 * Data for the cutoff advice (server-only): the depots of a campus (rest zones its commuter routes end at) and
 * their depot → campus drive (depot_drive_times, migration 20270102; unknown = 60 min).
 */
const db = typedDb as any;
export interface CutoffAdviceData {
  recommendedMin: number | null;
  longestDriveMin: number | null;
  depots: { id: string; name: string; driveMin: number | null }[];
}
/** `campusIds` null = every campus (all-campus roles). */
export async function loadCutoffAdvice(campusIds: string[] | null): Promise<CutoffAdviceData> {
  const empty: CutoffAdviceData = { recommendedMin: null, longestDriveMin: null, depots: [] };
  if (campusIds && !campusIds.length) return empty;
  const { data: routes, error } = await db.from("routes").select("id, campus_id, destination_campus_id, origin_campus_id, rest_zone_id, is_active, route_kind");
  if (error) return empty;
  const pairs = new Map<string, { campusId: string; depotId: string }>();
  for (const r of routes || []) {
    if (r.is_active === false || r.route_kind === "INTER_CAMPUS" || !r.rest_zone_id) continue;
    const campus = r.campus_id || r.destination_campus_id || r.origin_campus_id;
    if (!campus || (campusIds && !campusIds.includes(campus))) continue;
    pairs.set(`${campus}|${r.rest_zone_id}`, { campusId: campus, depotId: r.rest_zone_id });
  }
  if (!pairs.size) return empty;
  const depotIds = Array.from(new Set(Array.from(pairs.values()).map((p) => p.depotId)));
  const [{ data: drives }, { data: zones }] = await Promise.all([
    db.from("depot_drive_times").select("campus_id, rest_zone_id, duration_min").in("rest_zone_id", depotIds),
    db.from("rest_zones").select("id, name").in("id", depotIds),
  ]);
  const drive = new Map<string, number>((drives || []).map((d: any) => [`${d.campus_id}|${d.rest_zone_id}`, Number(d.duration_min)]));
  const name = new Map<string, string>((zones || []).map((z: any) => [z.id, z.name || "Depot"]));
  const depots = Array.from(pairs.entries()).map(([k, p]) => {
    const d = drive.get(k);
    return { id: p.depotId, name: name.get(p.depotId) || "Depot", driveMin: d != null && Number.isFinite(d) ? d : null };
  });
  const list = depots.map((d) => d.driveMin);
  return { recommendedMin: recommendedCutoffMinutes(list), longestDriveMin: longestDepotDriveMinutes(list), depots };
}
/** The `warning` text for a shift save (outgoing shifts only), or null when the cutoff is fine. */
export async function cutoffWarningFor(input: { direction: string | null | undefined; cutoffMin: number | undefined; campusIds: string[] | null }): Promise<string | null> {
  if (input.direction !== "CAMPUS_TO_HOME" || input.cutoffMin === undefined) return null;
  const a = await loadCutoffAdvice(input.campusIds).catch(() => null);
  if (!a || cutoffAdvice(input.cutoffMin, a.recommendedMin) === "ok") return null;
  return `${CUTOFF_WARNING} Recommended: at least ${a.recommendedMin} min.`;
}

import { supabaseAdmin } from "@/lib/supabaseClient";
import { getCampusScope } from "@/lib/security/campus-scope";
import { engineeringWriteDenied } from "@/lib/security/engineering";
import { settingsTargetRule } from "./settings-rules";

/**
 * Which transit settings a person may edit (server-only): the campuses they work on, and the shared
 * default only for the owner (or an admin / transport admin / manager who works on every campus while no
 * transport engineer is appointed). Engineers never edit the shared default.
 */
export async function settingsTargets(session: { userId: string; role: string }): Promise<{
  campuses: { id: string; name: string; hasOwn: boolean }[];
  canEditDefault: boolean;
}> {
  const [scope, campusesRes, rows, denied] = await Promise.all([
    getCampusScope(session),
    supabaseAdmin.from("campuses").select("id, name").order("name"),
    (supabaseAdmin as any).from("transport_settings").select("campus_id").not("campus_id", "is", null),
    engineeringWriteDenied(session, ["admin", "transport_admin", "transport_manager"]),
  ]);
  const all = (campusesRes.data || []) as { id: string; name: string | null }[];
  const own = new Set(((rows.data || []) as { campus_id: string }[]).map((r) => r.campus_id));
  const rule = settingsTargetRule({
    role: session.role,
    mayWrite: denied === null,
    scopeAll: scope.all,
    scopeIds: scope.all ? [] : scope.campusIds,
    allCampusIds: all.map((c) => c.id),
  });
  return {
    campuses: all.filter((c) => rule.campusIds.includes(c.id)).map((c) => ({ id: c.id, name: c.name || "Campus", hasOwn: own.has(c.id) })),
    canEditDefault: rule.canEditDefault,
  };
}

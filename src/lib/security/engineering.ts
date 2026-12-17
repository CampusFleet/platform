import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheGet, cacheSet } from "@/lib/redis";
import { roleSatisfies } from "./roles";
import { getCampusScope } from "./campus-scope";

/**
 * Technical setup (transit settings, RFID cards, ESP32 readers, door cameras, Bus Data Sources, bus camera
 * functions, seat marking, recorder setup) belongs to transport engineers (server-only).
 *
 * - Read: transport admins, managers, engineers (one role, one portal: not administrators or super_admin).
 * - Change: transport engineers. Transport admins (and managers where the screen allowed them before) keep
 *   changing it only while none of their campuses has a transport engineer, so nothing gets stuck before an
 *   engineer is appointed.
 */
export const ENGINEERING_READ_ROLES = ["transport_admin", "transport_manager", "transport_engineer"] as const;
export const canReadEngineering = (role: string | null | undefined) => roleSatisfies(role, ENGINEERING_READ_ROLES);

const db = supabaseAdmin as any;

/** True when a transport engineer belongs to the person's campus (60 s cache keyed by campusId). */
async function campusHasEngineer(session: { userId: string; role: string }): Promise<boolean> {
  const scope = await getCampusScope(session);
  if (scope.all) {
    const key = "engineer-present:all";
    const cached = await cacheGet<boolean>(key).catch(() => null);
    if (typeof cached === "boolean") return cached;
    const { data } = await db.from("users").select("id").eq("role", "transport_engineer").limit(1);
    const present = Boolean(data?.length);
    await cacheSet(key, present, 60).catch(() => {});
    return present;
  }
  if (!scope.campusIds.length) return false;
  for (const cid of scope.campusIds) {
    const key = `engineer-present:campus:${cid}`;
    const cached = await cacheGet<boolean>(key).catch(() => null);
    if (typeof cached === "boolean") {
      if (cached) return true;
      continue;
    }
    const { data } = await db
      .from("users")
      .select("id")
      .eq("role", "transport_engineer")
      .eq("campus_id", cid)
      .limit(1);
    const present = Boolean(data?.length);
    await cacheSet(key, present, 60).catch(() => {});
    if (present) return true;
  }
  return false;
}

/**
 * null when the person may change technical setup, else the reason to show.
 * `fallbackRoles`: who may change it while no engineer is appointed (default transport admin).
 */
export async function engineeringWriteDenied(
  session: { userId: string; role: string } | null,
  fallbackRoles: readonly string[] = ["transport_admin"]
): Promise<string | null> {
  if (!session) return "Authentication required.";
  if (session.role === "transport_engineer") return null;
  if (!roleSatisfies(session.role, fallbackRoles)) return "Only transport engineers can change this.";
  if (await campusHasEngineer(session)) return "Your campus has a transport engineer. Ask them to change this.";
  return null;
}

/** For screens: may this person edit (same rule as engineeringWriteDenied)? */
export async function canEditEngineering(session: { userId: string; role: string } | null, fallbackRoles?: readonly string[]) {
  return (await engineeringWriteDenied(session, fallbackRoles)) === null;
}

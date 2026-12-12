import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheGet, cacheSet } from "@/lib/redis";
import { roleSatisfies } from "./roles";
import { getCampusScope } from "./campus-scope";

/**
 * Technical setup (transit settings, RFID cards, ESP32 readers, door cameras, Bus Data Sources, bus camera
 * functions, seat marking, recorder setup) belongs to transport engineers (server-only).
 *
 * - Read: admins, transport admins, managers, engineers (and the owner).
 * - Change: transport engineers and the owner. Admins / transport admins (and managers where the screen
 *   allowed them before) keep changing it only while none of their campuses has a transport engineer,
 *   so nothing gets stuck before an engineer is appointed.
 */
export const ENGINEERING_READ_ROLES = ["admin", "transport_admin", "transport_manager", "transport_engineer"] as const;
export const canReadEngineering = (role: string | null | undefined) => roleSatisfies(role, ENGINEERING_READ_ROLES);

const db = supabaseAdmin as any;

/** True when a transport engineer is assigned to any of the person's campuses (60 s cache). */
async function campusHasEngineer(session: { userId: string; role: string }): Promise<boolean> {
  const key = `engineer-present:${session.userId}`;
  const cached = await cacheGet<boolean>(key).catch(() => null);
  if (typeof cached === "boolean") return cached;
  const scope = await getCampusScope(session);
  let present = false;
  if (scope.all) {
    const { data } = await db.from("users").select("id").eq("role", "transport_engineer").limit(1);
    present = Boolean(data?.length);
  } else if (scope.campusIds.length) {
    const { data: rows, error } = await db.from("user_campuses").select("user_id").in("campus_id", scope.campusIds);
    if (!error && rows?.length) {
      const { data: eng } = await db.from("users").select("id").eq("role", "transport_engineer").in("id", rows.map((r: { user_id: string }) => r.user_id)).limit(1);
      present = Boolean(eng?.length);
    }
  }
  await cacheSet(key, present, 60).catch(() => {});
  return present;
}

/**
 * null when the person may change technical setup, else the reason to show.
 * `fallbackRoles`: who may change it while no engineer is appointed (default admin + transport admin).
 */
export async function engineeringWriteDenied(
  session: { userId: string; role: string } | null,
  fallbackRoles: readonly string[] = ["admin", "transport_admin"]
): Promise<string | null> {
  if (!session) return "Authentication required.";
  if (session.role === "transport_engineer" || session.role === "owner") return null;
  if (!roleSatisfies(session.role, fallbackRoles)) return "Only transport engineers can change this.";
  if (await campusHasEngineer(session)) return "Your campus has a transport engineer. Ask them to change this.";
  return null;
}

/** For screens: may this person edit (same rule as engineeringWriteDenied)? */
export async function canEditEngineering(session: { userId: string; role: string } | null, fallbackRoles?: readonly string[]) {
  return (await engineeringWriteDenied(session, fallbackRoles)) === null;
}

import type { SessionPayload } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { isAdminRole, roleSatisfies } from "./roles";
export { isAdminRole, roleSatisfies };

/**
 * Who is calling an API route, resolved from the session only.
 * Routes must never trust a studentId / userId / role sent in the request body.
 */
/** Transport staff who manage the fleet (one role, one portal: administrators and super_admin are not here). */
export const MANAGE_ROLES = ["transport_admin", "transport_manager"] as const;
export const CREW_ROLES = ["conductor", "driver"] as const;
export const STAFF_ROLES = [...MANAGE_ROLES, ...CREW_ROLES] as const;

/** Transport admin or transport manager. */
export function isManageRole(role: string): boolean {
  return roleSatisfies(role, MANAGE_ROLES);
}

/** Who may change which route a bus runs (Bus routes board, /transport-admin/bus-routes). */
export const ROUTE_BOARD_ROLES = ["transport_admin"] as const;
export function isRouteBoardRole(role: string): boolean {
  return roleSatisfies(role, ROUTE_BOARD_ROLES);
}
export function isStaffRole(role: string): boolean {
  return roleSatisfies(role, STAFF_ROLES);
}

/** The students.id that belongs to the signed-in user, or null if there is no student row. */
export async function getOwnStudentId(userId: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from("students").select("id").eq("user_id", userId).maybeSingle();
  return data?.id ?? null;
}

/**
 * Resolves the student a request may act on.
 * Staff may act on the requested student; everyone else only on themselves.
 */
export async function resolveActingStudentId(
  session: SessionPayload,
  requestedStudentId: string | null | undefined
): Promise<{ studentId: string | null; isStaff: boolean }> {
  if (isStaffRole(session.role)) return { studentId: requestedStudentId || null, isStaff: true };
  return { studentId: await getOwnStudentId(session.userId), isStaff: false };
}

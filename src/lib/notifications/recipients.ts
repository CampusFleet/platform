import { supabaseAdmin } from "@/lib/supabaseClient";
/**
 * Who may receive a notification, by account role (server-only).
 *
 * Everyone signs up as a student, so staff accounts can still have a `students` row and old bookings.
 * Commuter messages (roll call, seat, boarding, shift time, leave early) go only to users whose role is
 * the audience of the feature. Use these helpers before inserting rows or calling `notifyUsers`.
 */
export const STUDENT_ONLY = ["student"] as const;
export const TEACHER_ONLY = ["teacher"] as const;
export const COMMUTER_ROLES = ["student", "teacher"] as const;

type Roles = readonly string[];

const uniqueIds = (ids: (string | null | undefined)[]) =>
  Array.from(new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0)));

/** Pure: keep the ids whose user row has one of the allowed roles, in input order. Unknown ids are dropped. */
export function keepAllowedRoles(userIds: (string | null | undefined)[], users: { id: string; role: string | null }[], roles: Roles): string[] {
  const roleById = new Map(users.map((u) => [String(u.id), u.role]));
  return uniqueIds(userIds).filter((id) => {
    const role = roleById.get(id);
    return typeof role === "string" && roles.includes(role);
  });
}

/** users.id list → only those whose role is in `roles`. On a lookup error nobody is returned (fail closed). */
export async function filterRecipientsByRole(userIds: (string | null | undefined)[], roles: Roles): Promise<string[]> {
  const ids = uniqueIds(userIds);
  if (ids.length === 0) return [];
  const { data, error } = await supabaseAdmin.from("users").select("id, role").in("id", ids);
  if (error) {
    console.warn("[notify] recipient role lookup failed:", error.code || error.message);
    return [];
  }
  return keepAllowedRoles(ids, (data || []) as { id: string; role: string | null }[], roles);
}

/** students.id list → their users.id, kept only when the account role is in `roles` (default: student). */
export async function studentRecipientUserIds(studentIds: (string | null | undefined)[], roles: Roles = STUDENT_ONLY): Promise<string[]> {
  const ids = uniqueIds(studentIds);
  if (ids.length === 0) return [];
  const { data, error } = await supabaseAdmin.from("students").select("id, user_id").in("id", ids);
  if (error) {
    console.warn("[notify] student lookup failed:", error.code || error.message);
    return [];
  }
  return filterRecipientsByRole(((data || []) as { user_id: string | null }[]).map((s) => s.user_id), roles);
}

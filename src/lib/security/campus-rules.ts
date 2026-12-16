/**
 * Single-campus scope rules (client- and server-safe; tests in src/test/campus-scope.test.ts).
 * The same rules are enforced in Postgres by change_user_role_and_campus, set_user_campus, and
 * invite_user_scoped (migration 20270111_single_campus_per_user.sql).
 *
 * - owner, developer: all campuses (users.campus_id = NULL).
 * - admin: exactly one campus, assigned by the owner.
 * - all other roles: exactly one campus; admin / transport_admin add or role-change stamps their own campus.
 */
export type CampusScope = { all: true } | { all: false; campusIds: string[] };

/** Roles that see every campus: the owner, and developers (errors are not tied to a campus). */
export const ALL_CAMPUS_ROLES = ["owner", "developer"] as const;

export function isAllCampusRole(role: string | null | undefined): boolean {
  return Boolean(role) && (ALL_CAMPUS_ROLES as readonly string[]).includes(role as string);
}

export function scopeAllows(scope: CampusScope, campusId: string | null | undefined): boolean {
  if (scope.all) return true;
  return Boolean(campusId) && scope.campusIds.includes(campusId as string);
}

/** True when any of the ids is in scope (e.g. a campus-to-campus route belongs to both campuses). */
export function scopeAllowsAny(scope: CampusScope, campusIds: (string | null | undefined)[]): boolean {
  return scope.all || campusIds.some((c) => scopeAllows(scope, c));
}

/**
 * May the actor change a target user's campus to `campusId`? Mirrors set_user_campus.
 * Only the owner can directly assign an admin's campus or transfer an already-assigned user.
 */
export function campusTransferAllowed(p: {
  actorId: string;
  actorRole: string;
  targetId: string;
  targetRole: string;
}): { ok: true } | { ok: false; reason: string } {
  if (p.actorId === p.targetId) return { ok: false, reason: "You cannot change your own campus." };
  if (p.actorRole !== "owner") return { ok: false, reason: "Only the owner can assign or transfer campuses." };
  if (isAllCampusRole(p.targetRole)) return { ok: false, reason: "Owners and developers always have all campuses." };
  return { ok: true };
}

/**
 * Decides whether a campus-scoped actor (admin / transport_admin) may update a target user's role
 * and stamp their own campus onto them. Blocks cross-campus hijacking (Decision 2A).
 */
export function canActorManageUserCampus(p: {
  actorRole: string;
  actorCampusId: string | null | undefined;
  targetCampusId: string | null | undefined;
}): { ok: true; nextCampusId: string | null } | { ok: false; reason: string } {
  if (p.actorRole === "owner") return { ok: true, nextCampusId: p.targetCampusId ?? null };
  if (p.actorRole !== "admin" && p.actorRole !== "transport_admin") {
    return { ok: false, reason: "You cannot manage users." };
  }
  if (!p.actorCampusId) {
    return {
      ok: false,
      reason: p.actorRole === "admin"
        ? "Ask the owner to assign your campus first."
        : "Ask your administrator to assign your campus first.",
    };
  }
  if (p.targetCampusId && p.targetCampusId !== p.actorCampusId) {
    return { ok: false, reason: "This person belongs to another campus. Ask the owner to transfer them." };
  }
  return { ok: true, nextCampusId: p.actorCampusId };
}

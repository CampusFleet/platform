/**
 * Campus scope rules (client- and server-safe; tests in src/test/campus-scope.test.ts).
 * The same rules are enforced in Postgres by set_user_campuses (migration 20261216).
 */
export type CampusScope = { all: true } | { all: false; campusIds: string[] };

/** Roles that see every campus: the owner, and developers (errors are not tied to a campus). */
export const ALL_CAMPUS_ROLES = ["owner", "developer"] as const;
/** Roles an administrator may assign campuses to. */
export const ADMIN_ASSIGNABLE_ROLES = ["transport_engineer", "transport_admin", "transport_manager"] as const;

export function scopeAllows(scope: CampusScope, campusId: string | null | undefined): boolean {
  if (scope.all) return true;
  return Boolean(campusId) && scope.campusIds.includes(campusId as string);
}

/** True when any of the ids is in scope (e.g. a campus-to-campus route belongs to both campuses). */
export function scopeAllowsAny(scope: CampusScope, campusIds: (string | null | undefined)[]): boolean {
  return scope.all || campusIds.some((c) => scopeAllows(scope, c));
}

/**
 * May the actor set the target's campuses to `requested`? Mirrors set_user_campuses.
 * `actorCampuses` = campuses the actor holds (ignored for the owner).
 */
export function campusChangeAllowed(p: {
  actorId: string;
  actorRole: string;
  actorCampuses: string[];
  targetId: string;
  targetRole: string;
  requested: string[];
}): { ok: true } | { ok: false; reason: string } {
  if (p.actorId === p.targetId) return { ok: false, reason: "You cannot change your own campuses." };
  if (p.actorRole === "owner") return { ok: true };
  if (p.actorRole !== "admin") return { ok: false, reason: "You cannot assign campuses." };
  if (!(ADMIN_ASSIGNABLE_ROLES as readonly string[]).includes(p.targetRole)) {
    return { ok: false, reason: "Administrators assign campuses to transport engineers, transport admins and transport managers only." };
  }
  if (p.requested.some((c) => !p.actorCampuses.includes(c))) return { ok: false, reason: "You can only give campuses you work on." };
  return { ok: true };
}

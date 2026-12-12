/**
 * Account roles and who may give which role (edge-, client- and server-safe; tests in src/test/roles.test.ts).
 *
 * - owner: top role. Creates campuses and gives them to administrators. Passes every check an admin passes.
 * - admin: works on the campuses the owner assigned. Assigns transport engineers, transport admins and
 *   transport managers to those campuses.
 * - transport_engineer: hardware and technical setup (cameras, RFID, ESP32, data sources, transit settings)
 *   on assigned campuses. Not a manager role: it does not see fees, students or dispatch.
 * - developer: the error inbox for every role. Not a manager role.
 * Nobody changes their own role.
 */
export const ALL_ROLES = [
  "owner",
  "admin",
  "transport_admin",
  "transport_manager",
  "transport_engineer",
  "developer",
  "teacher",
  "driver",
  "conductor",
  "student",
] as const;
export type AppRole = (typeof ALL_ROLES)[number];

export const ROLE_LABELS: Record<AppRole, string> = {
  owner: "Owner",
  admin: "Administrator",
  transport_admin: "Transport admin",
  transport_manager: "Transport manager",
  transport_engineer: "Transport engineer",
  developer: "Developer",
  teacher: "Teacher",
  driver: "Driver",
  conductor: "Conductor",
  student: "Student",
};

export const isAppRole = (r: unknown): r is AppRole => typeof r === "string" && (ALL_ROLES as readonly string[]).includes(r);

/** True for the owner and administrators (owner passes every admin check). */
export const isAdminRole = (role: string | null | undefined): boolean => role === "admin" || role === "owner";

/**
 * Does `role` pass a check that allows `allowed`? Same as `allowed.includes(role)`, except the owner
 * passes any check that allows "admin".
 */
export function roleSatisfies(role: string | null | undefined, allowed: readonly string[]): boolean {
  if (!role) return false;
  if (allowed.includes(role)) return true;
  return role === "owner" && allowed.includes("admin");
}

/** Roles each role may give to other people. */
const GRANTS: Record<AppRole, readonly AppRole[]> = {
  owner: ALL_ROLES,
  admin: ["transport_engineer", "transport_admin", "transport_manager", "teacher", "driver", "conductor", "student"],
  transport_admin: ["transport_manager", "teacher", "driver", "conductor", "student"],
  transport_manager: ["driver", "conductor"],
  transport_engineer: [],
  developer: [],
  teacher: [],
  driver: [],
  conductor: [],
  student: [],
};

/** May `actorRole` give `targetRole` to someone? */
export function canGrantRole(actorRole: string | null | undefined, targetRole: string): boolean {
  if (!isAppRole(actorRole) || !isAppRole(targetRole)) return false;
  return GRANTS[actorRole].includes(targetRole);
}

/** Roles `actorRole` may give, in display order. */
export function grantableRoles(actorRole: string | null | undefined): AppRole[] {
  return isAppRole(actorRole) ? [...GRANTS[actorRole]] : [];
}

/**
 * May the actor change a person's role from `currentRole` to `targetRole`? Both must be roles the actor can
 * give (so an admin can neither promote to nor demote from Administrator), and never their own account.
 */
export function canChangeRole(
  actor: { userId: string; role: string },
  target: { userId: string; currentRole: string | null | undefined },
  targetRole: string
): { ok: true } | { ok: false; reason: string } {
  if (actor.userId === target.userId) return { ok: false, reason: "You cannot change your own role. Ask someone above you." };
  if (!canGrantRole(actor.role, targetRole)) return { ok: false, reason: "You cannot give this role." };
  const current = target.currentRole || "student";
  if (!canGrantRole(actor.role, current)) return { ok: false, reason: "You cannot change the role of this person." };
  return { ok: true };
}

/** Home page of each role's portal. */
export function homeForRoleName(role: string | null | undefined): string {
  switch (role) {
    case "owner":
    case "admin":
      return "/admin";
    case "transport_admin":
      return "/transport-admin";
    case "transport_manager":
      return "/transport-manager";
    case "transport_engineer":
      return "/engineer";
    case "developer":
      return "/developer";
    case "driver":
      return "/driver";
    case "conductor":
      return "/conductor";
    case "teacher":
      return "/teacher";
    default:
      return "/portal";
  }
}

/**
 * Account roles, their portal, and who may give which role (edge-, client- and server-safe; tests in
 * src/test/roles.test.ts and src/test/portal-access.test.ts).
 *
 * One role, one portal (platform policy, Dec 2026): every role uses only its own portal and the APIs that
 * portal calls. No role passes another role's checks (super_admin no longer passes admin checks).
 * - super_admin: /super-admin. Creates campuses, gives them to administrators, makes super admins / administrators / developers,
 *   approves campus-to-campus special shifts.
 * - admin: /admin. Accounts below administrator, campuses to engineers and transport staff, campus details and
 *   fee zones, payroll, repairs, audit log.
 * - transport_engineer: /engineer. Hardware and technical setup on assigned campuses.
 * - developer: /developer. The error inbox.
 * Nobody changes their own role.
 */
export const ALL_ROLES = [
  "super_admin",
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
  super_admin: "Super Admin",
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

/** True for administrators only (super_admin has its own portal and checks). */
export const isAdminRole = (role: string | null | undefined): boolean => role === "admin";

/** Is `role` one of `allowed`? (No role passes another role's checks.) */
export function roleSatisfies(role: string | null | undefined, allowed: readonly string[]): boolean {
  return Boolean(role) && allowed.includes(role as string);
}

/** Roles each role may give to other people. Super admins make the top roles; administrators the rest. */
const GRANTS: Record<AppRole, readonly AppRole[]> = {
  super_admin: ["super_admin", "admin", "developer"],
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
 * Choices in the "Change role" menu for one person (same rule as canChangeRole). Super admins see the top roles
 * (and the person's current role); for a super admin / administrator / developer also Student, to take the role away.
 */
export function roleChoices(actorRole: string | null | undefined, currentRole: string | null | undefined): AppRole[] {
  const current = isAppRole(currentRole) ? currentRole : "student";
  if (actorRole === "super_admin") {
    const extra: AppRole[] = canGrantRole("super_admin", current) ? ["student"] : [current];
    return [...GRANTS.super_admin, ...extra].filter((r, i, a) => a.indexOf(r) === i);
  }
  return grantableRoles(actorRole);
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
  if (!isAppRole(targetRole)) return { ok: false, reason: "You cannot give this role." };
  const current = target.currentRole || "student";
  if (actor.role === "super_admin") {
    // Super admins give only the top roles (super_admin, administrator, developer). To take a top role away,
    // a super admin sets the person back to Student; an administrator of their campus then gives them any other role.
    if (canGrantRole("super_admin", targetRole)) return { ok: true };
    if (targetRole === "student" && canGrantRole("super_admin", current)) return { ok: true };
    return { ok: false, reason: "Administrators give this role. Ask an administrator of their campus." };
  }
  if (!canGrantRole(actor.role, targetRole)) return { ok: false, reason: "You cannot give this role." };
  if (!canGrantRole(actor.role, current)) return { ok: false, reason: "You cannot change the role of this person." };
  return { ok: true };
}

/** The one portal of each role (URL prefix). Unknown roles use the student portal. */
export const PORTAL_OF_ROLE: Record<AppRole, string> = {
  super_admin: "/super-admin",
  admin: "/admin",
  transport_admin: "/transport-admin",
  transport_manager: "/transport-manager",
  transport_engineer: "/engineer",
  developer: "/developer",
  teacher: "/teacher",
  driver: "/driver",
  conductor: "/conductor",
  student: "/portal",
};
export const ALL_PORTALS: readonly string[] = Object.values(PORTAL_OF_ROLE);

/** The portal a path belongs to ("/admin/users" → "/admin"), or null for shared pages (login, settings …). */
export function portalOfPath(pathname: string): string | null {
  return ALL_PORTALS.find((p) => pathname === p || pathname.startsWith(p + "/")) ?? null;
}

/** May `role` open `pathname`? Only its own portal (shared pages are open to everyone signed in). */
export function canOpenPath(role: string | null | undefined, pathname: string): boolean {
  const portal = portalOfPath(pathname);
  if (!portal) return true;
  return portal === (isAppRole(role) ? PORTAL_OF_ROLE[role] : "/portal");
}

/** Home page of each role's portal. */
export function homeForRoleName(role: string | null | undefined): string {
  switch (role) {
    case "super_admin":
      return "/super-admin";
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

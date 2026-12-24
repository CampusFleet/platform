/**
 * Who may see and change fuel (pure, client-safe). Transport admins manage fuel for their campus (writes are
 * scoped with getCampusScope); super admins read every campus; nobody else (managers see only the level on the
 * bus page). Middleware rule: `/api/transport-admin/fuel` in src/lib/security/api-access.ts.
 */
export const FUEL_WRITE_ROLES = ["transport_admin"] as const;
export const FUEL_READ_ROLES = ["transport_admin", "super_admin"] as const;
export type FuelAccess = "write" | "read" | null;

export function fuelAccess(role: string | null | undefined): FuelAccess {
  if (role && (FUEL_WRITE_ROLES as readonly string[]).includes(role)) return "write";
  if (role && (FUEL_READ_ROLES as readonly string[]).includes(role)) return "read";
  return null;
}

/**
 * Who may see and change fuel (pure, client-safe; docs/FUEL_BILLS.md "Who"). Transport admins manage fuel for their
 * campus (writes are scoped with getCampusScope); super admins read every campus. Transport managers only add fuel
 * bills and read the bills (list, photo) and sensor drops of their own campus; prices, pumps, budget, review,
 * expenses and bus settings stay transport admin. Middleware rules: `/api/transport-admin/fuel`, `/api/fuel` and
 * `/api/transport-manager/fuel` in src/lib/security/api-access.ts.
 */
export const FUEL_WRITE_ROLES = ["transport_admin"] as const;
export const FUEL_READ_ROLES = ["transport_admin", "super_admin"] as const;
export type FuelAccess = "write" | "read" | null;
/** The transport admin fuel desk (prices, pumps, budget, review, expenses, bus settings). Managers get null here. */
export function fuelAccess(role: string | null | undefined): FuelAccess {
  if (role && (FUEL_WRITE_ROLES as readonly string[]).includes(role)) return "write";
  if (role && (FUEL_READ_ROLES as readonly string[]).includes(role)) return "read";
  return null;
}
/** Who may take a fuel bill photo: driver (bus he crews today), transport admin and manager (own campus). */
export const FUEL_CAPTURE_ROLES = ["driver", "transport_admin", "transport_manager"] as const;
export const canCaptureFuelBill = (role: string | null | undefined): boolean => Boolean(role) && (FUEL_CAPTURE_ROLES as readonly string[]).includes(role as string);
/** Who may read fuel bills (list + photo) and sensor drops: the fuel desk roles plus the transport manager (read only). */
export const FUEL_BILL_VIEW_ROLES = [...FUEL_READ_ROLES, "transport_manager"] as const;
export function fuelBillViewAccess(role: string | null | undefined): FuelAccess {
  const desk = fuelAccess(role);
  if (desk) return desk;
  return role === "transport_manager" ? "read" : null;
}
/** Roles alerted about a bus's fuel (sensor drop, serious bill flags), always of the bus's campus. */
export const FUEL_ALERT_ROLES = ["transport_admin", "transport_manager"] as const;
/** Splits campus users into the people to alert, never the person who captured the bill. */
export function fuelAlertRecipients(users: { id: string; role: string }[], excludeUserId?: string | null): { admins: string[]; managers: string[] } {
  const keep = (role: string) => Array.from(new Set(users.filter((u) => u.role === role && u.id !== excludeUserId).map((u) => u.id)));
  return { admins: keep("transport_admin"), managers: keep("transport_manager") };
}
/** Where a manager opens a bill or a drop from an alert. */
export const managerFuelBillUrl = (billId: string) => `/transport-manager/fuel?bill=${encodeURIComponent(billId)}`;
export const managerFuelEventUrl = (eventId: string) => `/transport-manager/fuel?event=${encodeURIComponent(eventId)}`;
/**
 * The bus a driver may add a fuel bill for on the web Duty page: the bus of the trip shown, only when that trip is
 * one of his trips today. The server checks again (crewsBusToday).
 */
export function driverFuelBillBus(
  role: string | null | undefined,
  duty: { trip: { id: string; bus: { id: number; busNumber: number } } | null; trips: { id: string }[] } | null | undefined
): { id: number; busNumber: number } | null {
  if (role !== "driver" || !duty?.trip) return null;
  if (!duty.trips.some((t) => t.id === duty.trip!.id)) return null;
  return { id: duty.trip.bus.id, busNumber: duty.trip.bus.busNumber };
}

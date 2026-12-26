import { describe, expect, it } from "vitest";
import { ALL_ROLES, roleSatisfies } from "@/lib/security/roles";
import { resolveApiAccess } from "@/lib/security/api-access";
import { canCaptureFuelBill, driverFuelBillBus, fuelAccess, fuelAlertRecipients, fuelBillViewAccess, managerFuelBillUrl } from "@/lib/fuel/access";
import { scopeAllows } from "@/lib/security/campus-rules";

function apiAllowed(role: string, path: string, method = "GET"): boolean {
  const d = resolveApiAccess(path, method);
  if (d.kind !== "session") return true;
  return !d.roles || roleSatisfies(role, d.roles);
}
const PATHS = ["/api/transport-admin/fuel/prices", "/api/transport-admin/fuel/events", "/api/transport-admin/fuel/summary", "/api/transport-admin/fuel/events/x/receipt"];

describe("fuel access", () => {
  it("transport admin reads and writes; super admin only reads; nobody else", () => {
    for (const role of ALL_ROLES) {
      for (const p of PATHS) {
        expect(apiAllowed(role, p, "GET")).toBe(role === "transport_admin" || role === "super_admin");
        expect(apiAllowed(role, p, "POST")).toBe(role === "transport_admin");
        expect(apiAllowed(role, p, "PATCH")).toBe(role === "transport_admin");
      }
    }
  });
  it("handler rule matches the middleware rule", () => {
    expect(fuelAccess("transport_admin")).toBe("write");
    expect(fuelAccess("super_admin")).toBe("read");
    for (const r of ["transport_manager", "admin", "transport_engineer", "driver", "student", null]) expect(fuelAccess(r)).toBeNull();
  });
  it("the rest of /api/transport-admin keeps its rule", () => {
    expect(apiAllowed("transport_manager", "/api/transport-admin/trips")).toBe(true);
    expect(apiAllowed("super_admin", "/api/transport-admin/trips")).toBe(false);
  });
  it("campus scope: a transport admin writes only their campus, super admin sees all", () => {
    expect(scopeAllows({ all: false, campusIds: ["A"] }, "A")).toBe(true);
    expect(scopeAllows({ all: false, campusIds: ["A"] }, "B")).toBe(false);
    expect(scopeAllows({ all: false, campusIds: [] }, "A")).toBe(false);
    expect(scopeAllows({ all: true }, "B")).toBe(true);
  });
});
describe("fuel bills: managers and drivers", () => {
  it("capture: driver, transport admin, transport manager; nobody else", () => {
    for (const role of ALL_ROLES) expect(canCaptureFuelBill(role), role).toBe(["driver", "transport_admin", "transport_manager"].includes(role));
    expect(canCaptureFuelBill(null)).toBe(false);
  });
  it("bill viewing: the desk roles plus the transport manager (read only); managers keep no desk access", () => {
    expect(fuelBillViewAccess("transport_admin")).toBe("write");
    expect(fuelBillViewAccess("super_admin")).toBe("read");
    expect(fuelBillViewAccess("transport_manager")).toBe("read");
    expect(fuelAccess("transport_manager")).toBeNull();
    for (const r of ["admin", "transport_engineer", "driver", "conductor", "student", null]) expect(fuelBillViewAccess(r)).toBeNull();
  });
  it("manager desk paths stay closed: prices, pumps, budget, review, expenses, CSV", () => {
    for (const [p, m] of [
      ["/api/transport-admin/fuel/prices", "POST"],
      ["/api/transport-admin/fuel/pumps", "POST"],
      ["/api/transport-admin/fuel/pumps", "DELETE"],
      ["/api/transport-admin/fuel/budget", "PUT"],
      ["/api/transport-admin/fuel/bills/x", "PATCH"],
      ["/api/transport-admin/fuel/buses/7", "PATCH"],
      ["/api/transport-admin/fuel/expenses", "GET"],
      ["/api/transport-admin/fuel/bills.csv", "GET"],
      ["/api/transport-admin/fuel/bills", "GET"],
    ] as const)
      expect(apiAllowed("transport_manager", p, m), `${m} ${p}`).toBe(false);
    expect(apiAllowed("transport_manager", "/api/fuel/bills", "POST")).toBe(true);
    expect(apiAllowed("transport_manager", "/api/transport-manager/fuel/bills")).toBe(true);
    expect(apiAllowed("transport_admin", "/api/transport-manager/fuel/bills")).toBe(false);
  });
  it("driver web button: only for the bus of one of today's trips", () => {
    const trip = { id: "t1", bus: { id: 7, busNumber: 37 } };
    expect(driverFuelBillBus("driver", { trip, trips: [{ id: "t1" }, { id: "t2" }] })).toEqual({ id: 7, busNumber: 37 });
    expect(driverFuelBillBus("driver", { trip, trips: [{ id: "t2" }] })).toBeNull(); // not a trip of today
    expect(driverFuelBillBus("driver", { trip: null, trips: [] })).toBeNull(); // no trip today
    expect(driverFuelBillBus("driver", null)).toBeNull();
    expect(driverFuelBillBus("conductor", { trip, trips: [{ id: "t1" }] })).toBeNull();
  });
  it("alerts go to the campus admins and managers, never the person who captured the bill", () => {
    const users = [
      { id: "a1", role: "transport_admin" },
      { id: "a2", role: "transport_admin" },
      { id: "m1", role: "transport_manager" },
      { id: "m2", role: "transport_manager" },
      { id: "d1", role: "driver" },
    ];
    expect(fuelAlertRecipients(users, "m1")).toEqual({ admins: ["a1", "a2"], managers: ["m2"] });
    expect(fuelAlertRecipients(users, "a1")).toEqual({ admins: ["a2"], managers: ["m1", "m2"] });
    expect(fuelAlertRecipients(users)).toEqual({ admins: ["a1", "a2"], managers: ["m1", "m2"] });
    expect(managerFuelBillUrl("b-1")).toBe("/transport-manager/fuel?bill=b-1");
  });
});

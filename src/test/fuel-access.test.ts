import { describe, expect, it } from "vitest";
import { ALL_ROLES, roleSatisfies } from "@/lib/security/roles";
import { resolveApiAccess } from "@/lib/security/api-access";
import { fuelAccess } from "@/lib/fuel/access";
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

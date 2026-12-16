import { describe, expect, it } from "vitest";
import { ALL_ROLES, canOpenPath, homeForRoleName, PORTAL_OF_ROLE, roleSatisfies } from "@/lib/security/roles";
import { resolveApiAccess } from "@/lib/security/api-access";

/** One role, one portal (owner decision, Dec 2026): pages and API rules. */
function apiAllowed(role: string, path: string, method = "GET"): boolean {
  const d = resolveApiAccess(path, method);
  if (d.kind !== "session") return true; // public / device: checked in the handler
  return !d.roles || roleSatisfies(role, d.roles);
}

describe("pages: each role opens only its own portal", () => {
  it("every role's home is its portal", () => {
    for (const r of ALL_ROLES) expect(homeForRoleName(r)).toBe(PORTAL_OF_ROLE[r]);
  });
  it("no role opens another portal", () => {
    for (const r of ALL_ROLES) {
      for (const [other, portal] of Object.entries(PORTAL_OF_ROLE)) {
        expect(canOpenPath(r, `${portal}/settings`)).toBe(other === r);
      }
    }
  });
  it("administrators and the owner no longer open the transport portals", () => {
    for (const r of ["owner", "admin"]) {
      expect(canOpenPath(r, "/transport-admin")).toBe(false);
      expect(canOpenPath(r, "/transport-manager/live")).toBe(false);
      expect(canOpenPath(r, "/portal")).toBe(false);
      expect(canOpenPath(r, "/driver")).toBe(false);
    }
    expect(canOpenPath("owner", "/admin/users")).toBe(false);
    expect(canOpenPath("transport_admin", "/transport-manager")).toBe(false);
  });
  it("shared pages stay open, and a prefix is not a portal", () => {
    expect(canOpenPath("admin", "/chat")).toBe(true);
    expect(canOpenPath("student", "/login")).toBe(true);
    expect(canOpenPath("admin", "/administration")).toBe(true); // not "/admin"
    expect(canOpenPath(undefined, "/portal")).toBe(true);
    expect(canOpenPath(undefined, "/admin")).toBe(false);
  });
});

describe("API rules follow the portals", () => {
  it("administrators reach their portal's APIs only", () => {
    expect(apiAllowed("admin", "/api/admin/users")).toBe(true);
    expect(apiAllowed("admin", "/api/owner/user-campus", "POST")).toBe(false);
    expect(apiAllowed("admin", "/api/maintenance/requests", "POST")).toBe(true);
    expect(apiAllowed("admin", "/api/zones", "POST")).toBe(true);
    expect(apiAllowed("admin", "/api/campus", "PATCH")).toBe(true);
    expect(apiAllowed("admin", "/api/audit-logs")).toBe(true);
    expect(apiAllowed("admin", "/api/staff/salary/admin")).toBe(true);
    for (const p of ["/api/transport-admin/routes", "/api/transport-manager/fleet-live", "/api/dispatch", "/api/merges", "/api/crew/duty", "/api/owner/approvals", "/api/developer/errors"]) {
      expect(apiAllowed("admin", p)).toBe(false);
    }
    expect(apiAllowed("admin", "/api/shifts", "POST")).toBe(false);
    expect(apiAllowed("admin", "/api/fleet/settings", "PUT")).toBe(false);
  });
  it("the owner reaches the owner portal's APIs only", () => {
    for (const p of ["/api/owner/approvals", "/api/owner/user-campus", "/api/admin/users", "/api/audit-logs"]) expect(apiAllowed("owner", p)).toBe(true);
    expect(apiAllowed("owner", "/api/admin/update-role", "POST")).toBe(true);
    expect(apiAllowed("owner", "/api/campus", "POST")).toBe(true);
    for (const p of ["/api/transport-admin/buses", "/api/transport-manager/dispatch", "/api/developer/errors", "/api/maintenance/requests", "/api/staff/salary/admin"]) {
      expect(apiAllowed("owner", p)).toBe(false);
    }
  });
  it("transport roles, engineers and developers keep their APIs", () => {
    expect(apiAllowed("transport_admin", "/api/transport-manager/fleet-live")).toBe(true); // Live fleet in the TA portal
    expect(apiAllowed("transport_admin", "/api/admin/users")).toBe(true);
    expect(apiAllowed("transport_admin", "/api/audit-logs")).toBe(true);
    expect(apiAllowed("transport_manager", "/api/audit-logs")).toBe(false);
    expect(apiAllowed("transport_manager", "/api/admin/users")).toBe(false);
    expect(apiAllowed("transport_engineer", "/api/telematics/devices", "POST")).toBe(true);
    expect(apiAllowed("transport_engineer", "/api/transport-admin/routes")).toBe(false);
    expect(apiAllowed("developer", "/api/developer/errors")).toBe(true);
    expect(apiAllowed("developer", "/api/admin/users")).toBe(false);
    expect(apiAllowed("teacher", "/api/teacher/today-arrivals")).toBe(true);
    expect(apiAllowed("admin", "/api/teacher/today-arrivals")).toBe(false);
  });
});

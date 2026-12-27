import { describe, expect, it } from "vitest";
import { ALL_ROLES, canOpenPath, homeForRoleName, PORTAL_OF_ROLE, roleSatisfies } from "@/lib/security/roles";
import { resolveApiAccess } from "@/lib/security/api-access";

/** One role, one portal (platform policy, Dec 2026): pages and API rules. */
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
  it("administrators and super_admin no longer open the transport portals", () => {
    for (const r of ["super_admin", "admin"]) {
      expect(canOpenPath(r, "/transport-admin")).toBe(false);
      expect(canOpenPath(r, "/transport-manager/live")).toBe(false);
      expect(canOpenPath(r, "/portal")).toBe(false);
      expect(canOpenPath(r, "/driver")).toBe(false);
    }
    expect(canOpenPath("super_admin", "/super-admin/routes")).toBe(true);
    expect(canOpenPath("transport_admin", "/super-admin/routes")).toBe(false);
    expect(canOpenPath("super_admin", "/admin/users")).toBe(false);
    expect(canOpenPath("admin", "/admin/zones")).toBe(true);
    expect(canOpenPath("super_admin", "/admin/zones")).toBe(false);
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
    expect(apiAllowed("admin", "/api/super-admin/user-campus", "POST")).toBe(false);
    expect(apiAllowed("admin", "/api/maintenance/requests", "POST")).toBe(true);
    expect(apiAllowed("admin", "/api/zones", "POST")).toBe(true);
    expect(apiAllowed("admin", "/api/campus", "PATCH")).toBe(true);
    expect(apiAllowed("admin", "/api/audit-logs")).toBe(true);
    expect(apiAllowed("admin", "/api/staff/salary/admin")).toBe(true);
    for (const p of ["/api/transport-admin/routes", "/api/transport-manager/fleet-live", "/api/dispatch", "/api/merges", "/api/crew/duty", "/api/super-admin/trips", "/api/super-admin/approvals", "/api/developer/errors"]) {
      expect(apiAllowed("admin", p)).toBe(false);
    }
    expect(apiAllowed("admin", "/api/shifts", "POST")).toBe(false);
    expect(apiAllowed("admin", "/api/fleet/settings", "PUT")).toBe(false);
  });
  it("super_admin reaches the super-admin portal's APIs only", () => {
    for (const p of ["/api/super-admin/trips", "/api/super-admin/approvals", "/api/super-admin/routes", "/api/super-admin/user-campus", "/api/admin/users", "/api/audit-logs"]) expect(apiAllowed("super_admin", p)).toBe(true);
    expect(apiAllowed("super_admin", "/api/super-admin/routes", "PUT")).toBe(true);
    expect(apiAllowed("super_admin", "/api/super-admin/routes", "DELETE")).toBe(true);
    expect(apiAllowed("transport_admin", "/api/super-admin/routes", "GET")).toBe(false);
    expect(apiAllowed("transport_admin", "/api/super-admin/routes", "PUT")).toBe(false);
    expect(apiAllowed("super_admin", "/api/admin/update-role", "POST")).toBe(true);
    expect(apiAllowed("super_admin", "/api/campus", "POST")).toBe(true);
    for (const p of ["/api/transport-admin/buses", "/api/transport-admin/routes", "/api/transport-manager/dispatch", "/api/developer/errors", "/api/maintenance/requests", "/api/staff/salary/admin"]) {
      expect(apiAllowed("super_admin", p)).toBe(false);
    }
    expect(apiAllowed("owner", "/api/super-admin/routes")).toBe(false);
    expect(apiAllowed("owner", "/api/admin/users")).toBe(false);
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
  it("RFID reader setup is the engineer portal only; card lists are engineering roles only", () => {
    for (const path of ["/api/engineer/rfid-readers", "/api/engineer/bus-displays", "/api/engineer/devices/switch"]) {
      expect(apiAllowed("transport_engineer", path, path.endsWith("provision") || path.endsWith("confirm") ? "POST" : "GET")).toBe(true);
      for (const r of ["transport_admin", "transport_manager", "admin", "super_admin", "student", "driver", "conductor"]) expect(apiAllowed(r, path, "POST")).toBe(false);
    }
    expect(apiAllowed("transport_engineer", "/api/telematics/rfid/students")).toBe(true);
    expect(apiAllowed("student", "/api/telematics/rfid/students")).toBe(false);
    expect(apiAllowed("conductor", "/api/telematics/rfid/latest-tap")).toBe(false);
    // The readers themselves: device path, signature checked in the handler.
    expect(resolveApiAccess("/api/telematics/rfid", "POST")).toEqual({ kind: "device" });
  });
  it("Bus device setup is the developer portal only", () => {
    const paths: [string, string][] = [
      ["/api/developer/devices", "GET"],
      ["/api/developer/devices/rfid-readers/provision", "POST"],
      ["/api/developer/devices/rfid-readers/confirm", "POST"],
      ["/api/developer/devices/rfid-readers/firmware/app.bin", "GET"],
      ["/api/developer/devices/rfid-readers/00000000-0000-0000-0000-000000000000", "DELETE"],
      ["/api/developer/devices/bus-displays/provision", "POST"],
      ["/api/developer/devices/bus-displays/check", "POST"],
      ["/api/developer/devices/bus-displays/00000000-0000-0000-0000-000000000000/confirm", "POST"],
      ["/api/developer/devices/bus-displays/00000000-0000-0000-0000-000000000000", "DELETE"],
      ["/api/developer/devices/bus-displays/firmware/app.bin", "GET"],
    ];
    for (const [path, m] of paths) {
      expect(apiAllowed("developer", path, m)).toBe(true);
      for (const r of ["transport_engineer", "transport_admin", "transport_manager", "admin", "super_admin", "student", "driver", "conductor"]) {
        expect(apiAllowed(r, path, m)).toBe(false);
      }
    }
  });
  it("Student trust score is staff only: students and conductors never reach /api/trust/*", () => {
    const paths: [string, string][] = [
      ["/api/trust/students", "GET"],
      ["/api/trust/students/s-1", "GET"],
      ["/api/trust/flags/f-1/review", "POST"],
      ["/api/transport-admin/trust-settings", "GET"],
      ["/api/transport-admin/trust-settings", "PATCH"],
    ];
    for (const [path, m] of paths) {
      for (const r of ["student", "conductor", "driver", "teacher"]) expect(apiAllowed(r, path, m)).toBe(false);
    }
    for (const r of ["transport_manager", "transport_admin", "super_admin"]) expect(apiAllowed(r, "/api/trust/students", "GET")).toBe(true);
    expect(apiAllowed("super_admin", "/api/trust/flags/f-1/review", "POST")).toBe(false);
    expect(apiAllowed("transport_manager", "/api/trust/flags/f-1/review", "POST")).toBe(true);
    expect(apiAllowed("transport_manager", "/api/transport-admin/trust-settings", "GET")).toBe(true);
    expect(apiAllowed("transport_manager", "/api/transport-admin/trust-settings", "PATCH")).toBe(false);
    expect(apiAllowed("transport_admin", "/api/transport-admin/trust-settings", "PATCH")).toBe(true);
  });
  it("RFID self-link is students only", () => {
    for (const m of ["GET", "POST", "DELETE"]) {
      expect(apiAllowed("student", "/api/students/rfid-link", m)).toBe(true);
      for (const r of ["transport_engineer", "transport_admin", "transport_manager", "admin", "super_admin", "developer", "teacher", "driver", "conductor"]) {
        expect(apiAllowed(r, "/api/students/rfid-link", m)).toBe(false);
      }
    }
  });
});

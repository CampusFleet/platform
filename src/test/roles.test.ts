import { describe, expect, it } from "vitest";
import { canChangeRole, canGrantRole, grantableRoles, homeForRoleName, roleSatisfies } from "@/lib/security/roles";
import { isManageRole } from "@/lib/security/actor";

describe("who may give which role", () => {
  it("only the owner makes owners, administrators and developers", () => {
    for (const r of ["owner", "admin", "developer"]) {
      expect(canGrantRole("owner", r)).toBe(true);
      expect(canGrantRole("admin", r)).toBe(false);
      expect(canGrantRole("transport_admin", r)).toBe(false);
      expect(canGrantRole("transport_manager", r)).toBe(false);
    }
  });

  it("administrators give engineer, transport admin and manager roles", () => {
    for (const r of ["transport_engineer", "transport_admin", "transport_manager"]) expect(canGrantRole("admin", r)).toBe(true);
    expect(canGrantRole("transport_admin", "transport_engineer")).toBe(false);
    expect(canGrantRole("transport_admin", "transport_admin")).toBe(false);
    expect(canGrantRole("transport_manager", "transport_manager")).toBe(false);
    expect(grantableRoles("transport_manager")).toEqual(["driver", "conductor"]);
    expect(grantableRoles("student")).toEqual([]);
    expect(canGrantRole("admin", "made_up")).toBe(false);
  });

  it("nobody changes their own role, or the role of someone above them", () => {
    const admin = { userId: "u1", role: "admin" };
    expect(canChangeRole(admin, { userId: "u1", currentRole: "admin" }, "owner").ok).toBe(false);
    expect(canChangeRole(admin, { userId: "u2", currentRole: "admin" }, "student").ok).toBe(false); // can't demote an admin
    expect(canChangeRole(admin, { userId: "u2", currentRole: "student" }, "transport_engineer").ok).toBe(true);
    expect(canChangeRole({ userId: "m", role: "transport_manager" }, { userId: "u3", currentRole: "student" }, "admin").ok).toBe(false);
    expect(canChangeRole({ userId: "o", role: "owner" }, { userId: "u2", currentRole: "admin" }, "student").ok).toBe(true);
  });

  it("the owner passes admin checks; engineers and developers are not managers", () => {
    expect(roleSatisfies("owner", ["admin"])).toBe(true);
    expect(roleSatisfies("owner", ["transport_manager"])).toBe(false);
    expect(isManageRole("owner")).toBe(true);
    expect(isManageRole("transport_engineer")).toBe(false);
    expect(isManageRole("developer")).toBe(false);
    expect(homeForRoleName("transport_engineer")).toBe("/engineer");
    expect(homeForRoleName("developer")).toBe("/developer");
  });
});

import { describe, expect, it } from "vitest";
import { canChangeRole, canGrantRole, grantableRoles, homeForRoleName, isAdminRole, roleChoices, roleSatisfies } from "@/lib/security/roles";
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
    const owner = { userId: "o", role: "owner" };
    expect(canChangeRole(owner, { userId: "o", currentRole: "owner" }, "admin").ok).toBe(false); // not their own
  });
  it("the owner gives only the top roles (or Student to take one away); administrators give the rest", () => {
    const owner = { userId: "o", role: "owner" };
    expect(canChangeRole(owner, { userId: "u2", currentRole: "student" }, "admin").ok).toBe(true);
    expect(canChangeRole(owner, { userId: "u2", currentRole: "admin" }, "student").ok).toBe(true); // take the role away
    expect(canChangeRole(owner, { userId: "u2", currentRole: "admin" }, "teacher").ok).toBe(false);
    expect(canChangeRole(owner, { userId: "u2", currentRole: "developer" }, "transport_engineer").ok).toBe(false);
    expect(canChangeRole(owner, { userId: "u2", currentRole: "admin" }, "developer").ok).toBe(true);
    expect(canChangeRole(owner, { userId: "u2", currentRole: "student" }, "transport_admin").ok).toBe(false);
    expect(canChangeRole(owner, { userId: "u2", currentRole: "driver" }, "conductor").ok).toBe(false);
    expect(grantableRoles("owner")).toEqual(["owner", "admin", "developer"]);
    expect(roleChoices("owner", "student")).toEqual(["owner", "admin", "developer", "student"]);
    expect(roleChoices("owner", "admin")).toEqual(["owner", "admin", "developer", "student"]);
    expect(roleChoices("owner", "driver")).toEqual(["owner", "admin", "developer", "driver"]);
    expect(roleChoices("admin", "student")).toEqual(grantableRoles("admin"));
  });
  it("no role passes another role's checks", () => {
    expect(roleSatisfies("owner", ["admin"])).toBe(false);
    expect(roleSatisfies("admin", ["admin"])).toBe(true);
    expect(isAdminRole("owner")).toBe(false);
    expect(isManageRole("owner")).toBe(false);
    expect(isManageRole("admin")).toBe(false);
    expect(isManageRole("transport_admin")).toBe(true);
    expect(isManageRole("transport_engineer")).toBe(false);
    expect(isManageRole("developer")).toBe(false);
    expect(homeForRoleName("owner")).toBe("/owner");
    expect(homeForRoleName("transport_engineer")).toBe("/engineer");
    expect(homeForRoleName("developer")).toBe("/developer");
  });
});

import { describe, expect, it } from "vitest";
import {
  canActorManageUserCampus,
  campusTransferAllowed,
  isAllCampusRole,
  scopeAllows,
  scopeAllowsAny,
} from "@/lib/security/campus-rules";

describe("single-campus scope rules", () => {
  it("treats super_admin and developer as all-campus roles", () => {
    expect(isAllCampusRole("super_admin")).toBe(true);
    expect(isAllCampusRole("developer")).toBe(true);
    expect(isAllCampusRole("admin")).toBe(false);
    expect(isAllCampusRole("transport_admin")).toBe(false);
    expect(isAllCampusRole("transport_engineer")).toBe(false);
    expect(isAllCampusRole("student")).toBe(false);
  });

  it("allows only campuses in scope", () => {
    expect(scopeAllows({ all: true }, "B")).toBe(true);
    expect(scopeAllows({ all: false, campusIds: ["A"] }, "A")).toBe(true);
    expect(scopeAllows({ all: false, campusIds: ["A"] }, "B")).toBe(false);
    expect(scopeAllows({ all: false, campusIds: ["A"] }, null)).toBe(false);
    expect(scopeAllows({ all: false, campusIds: [] }, "A")).toBe(false);
    expect(scopeAllowsAny({ all: false, campusIds: ["A"] }, ["B", "A"])).toBe(true); // campus-to-campus route
  });

  it("only super_admin assigns or transfers campuses, never self or global roles", () => {
    expect(campusTransferAllowed({ actorId: "sa1", actorRole: "super_admin", targetId: "a1", targetRole: "admin" }).ok).toBe(true);
    expect(campusTransferAllowed({ actorId: "sa1", actorRole: "super_admin", targetId: "d1", targetRole: "developer" }).ok).toBe(false);
    expect(campusTransferAllowed({ actorId: "sa1", actorRole: "super_admin", targetId: "sa1", targetRole: "admin" }).ok).toBe(false);
    expect(campusTransferAllowed({ actorId: "a1", actorRole: "admin", targetId: "t1", targetRole: "transport_admin" }).ok).toBe(false);
    expect(campusTransferAllowed({ actorId: "ta1", actorRole: "transport_admin", targetId: "d1", targetRole: "driver" }).ok).toBe(false);
  });

  it("admin / transport_admin stamp own campus on same-campus or unassigned targets and cannot steal from another campus", () => {
    // Same campus allowed -> stays on actor campus
    expect(canActorManageUserCampus({ actorRole: "admin", actorCampusId: "A", targetCampusId: "A" })).toEqual({ ok: true, nextCampusId: "A" });
    expect(canActorManageUserCampus({ actorRole: "transport_admin", actorCampusId: "A", targetCampusId: "A" })).toEqual({ ok: true, nextCampusId: "A" });
    // Unassigned allowed -> claimed into actor campus
    expect(canActorManageUserCampus({ actorRole: "admin", actorCampusId: "A", targetCampusId: null })).toEqual({ ok: true, nextCampusId: "A" });
    expect(canActorManageUserCampus({ actorRole: "transport_admin", actorCampusId: "B", targetCampusId: undefined })).toEqual({ ok: true, nextCampusId: "B" });
    // Cross-campus blocked (no tenant hijacking)
    expect(canActorManageUserCampus({ actorRole: "admin", actorCampusId: "A", targetCampusId: "B" }).ok).toBe(false);
    expect(canActorManageUserCampus({ actorRole: "transport_admin", actorCampusId: "A", targetCampusId: "B" }).ok).toBe(false);
    // Unassigned actor blocked (fail closed)
    expect(canActorManageUserCampus({ actorRole: "admin", actorCampusId: null, targetCampusId: null }).ok).toBe(false);
    expect(canActorManageUserCampus({ actorRole: "transport_admin", actorCampusId: null, targetCampusId: "A" }).ok).toBe(false);
  });
});

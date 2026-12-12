import { describe, expect, it } from "vitest";
import { campusChangeAllowed, scopeAllows, scopeAllowsAny } from "@/lib/security/campus-rules";

const base = { actorId: "a1", actorCampuses: ["A"], targetId: "t1" };

describe("campus scope", () => {
  it("allows only campuses in scope", () => {
    expect(scopeAllows({ all: true }, "B")).toBe(true);
    expect(scopeAllows({ all: false, campusIds: ["A"] }, "A")).toBe(true);
    expect(scopeAllows({ all: false, campusIds: ["A"] }, "B")).toBe(false);
    expect(scopeAllows({ all: false, campusIds: ["A"] }, null)).toBe(false);
    expect(scopeAllowsAny({ all: false, campusIds: ["A"] }, ["B", "A"])).toBe(true); // campus-to-campus route
  });

  it("owner assigns any campus; admin only own campuses to engineer / transport roles", () => {
    expect(campusChangeAllowed({ ...base, actorRole: "owner", targetRole: "admin", requested: ["B"] }).ok).toBe(true);
    expect(campusChangeAllowed({ ...base, actorRole: "admin", targetRole: "transport_engineer", requested: ["A"] }).ok).toBe(true);
    expect(campusChangeAllowed({ ...base, actorRole: "admin", targetRole: "transport_engineer", requested: ["B"] }).ok).toBe(false);
    expect(campusChangeAllowed({ ...base, actorRole: "admin", targetRole: "admin", requested: ["A"] }).ok).toBe(false);
    expect(campusChangeAllowed({ ...base, actorRole: "transport_admin", targetRole: "transport_manager", requested: ["A"] }).ok).toBe(false);
    expect(campusChangeAllowed({ ...base, targetId: "a1", actorRole: "owner", targetRole: "owner", requested: ["A"] }).ok).toBe(false);
  });
});

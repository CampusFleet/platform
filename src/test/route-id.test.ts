import { describe, expect, it } from "vitest";
import { createRouteId, isValidTypeId } from "@/lib/id";
import { isSafeId } from "@/lib/security/safe-id";
import { routeInput } from "@/lib/admin/fleet";

describe("route TypeID standardization", () => {
  it("generates unique, URL-safe, isSafeId-compatible rt_ TypeIDs", () => {
    const ids = Array.from({ length: 20 }, () => createRouteId());
    expect(new Set(ids).size).toBe(20);
    for (const id of ids) {
      expect(id.startsWith("rt_")).toBe(true);
      expect(isValidTypeId(id, "rt")).toBe(true);
      expect(isSafeId(id)).toBe(true);
    }
  });

  it("allows omitting id on route create and rejects unsafe ids", () => {
    const created = routeInput.safeParse({ name: "Test Corridor", code: "BHT-99" });
    expect(created.success).toBe(true);
    if (created.success) expect(created.data.id).toBeUndefined();

    const bad = routeInput.safeParse({ id: "bad,id.or(1=1)", name: "Test Corridor" });
    expect(bad.success).toBe(false);
  });
});


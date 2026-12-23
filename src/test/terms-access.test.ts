import { it, expect } from "vitest";
import { resolveApiAccess } from "@/lib/security/api-access";
it("terms access", () => {
  expect(resolveApiAccess("/api/terms", "GET").kind).toBe("public");
  expect(resolveApiAccess("/api/terms/status", "GET").kind).toBe("session");
  expect(resolveApiAccess("/api/super-admin/terms", "POST")).toMatchObject({ kind: "session" });
});

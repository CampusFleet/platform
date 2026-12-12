import { describe, expect, it } from "vitest";
import { canReadEngineering, engineeringWriteDenied } from "@/lib/security/engineering";

describe("technical setup access", () => {
  it("engineers change it; the owner, crew and students never (one role, one portal)", async () => {
    expect(await engineeringWriteDenied({ userId: "e", role: "transport_engineer" })).toBeNull();
    expect(await engineeringWriteDenied({ userId: "o", role: "owner" })).toMatch(/engineers/);
    expect(await engineeringWriteDenied({ userId: "a", role: "admin" })).toMatch(/engineers/);
    expect(await engineeringWriteDenied({ userId: "d", role: "driver" })).toMatch(/engineers/);
    expect(await engineeringWriteDenied({ userId: "m", role: "transport_manager" })).toMatch(/engineers/); // not a fallback role by default
    expect(await engineeringWriteDenied(null)).toMatch(/Authentication/);
  });
  it("engineers can read; developers and students cannot", () => {
    expect(canReadEngineering("transport_engineer")).toBe(true);
    expect(canReadEngineering("owner")).toBe(false);
    expect(canReadEngineering("admin")).toBe(false);
    expect(canReadEngineering("transport_admin")).toBe(true);
    expect(canReadEngineering("developer")).toBe(false);
    expect(canReadEngineering("student")).toBe(false);
  });
});

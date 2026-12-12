import { describe, expect, it } from "vitest";
import { canReadEngineering, engineeringWriteDenied } from "@/lib/security/engineering";

describe("technical setup access", () => {
  it("engineers and the owner change it; crew and students never", async () => {
    expect(await engineeringWriteDenied({ userId: "e", role: "transport_engineer" })).toBeNull();
    expect(await engineeringWriteDenied({ userId: "o", role: "owner" })).toBeNull();
    expect(await engineeringWriteDenied({ userId: "d", role: "driver" })).toMatch(/engineers/);
    expect(await engineeringWriteDenied({ userId: "m", role: "transport_manager" })).toMatch(/engineers/); // not a fallback role by default
    expect(await engineeringWriteDenied(null)).toMatch(/Authentication/);
  });
  it("engineers can read; developers and students cannot", () => {
    expect(canReadEngineering("transport_engineer")).toBe(true);
    expect(canReadEngineering("owner")).toBe(true);
    expect(canReadEngineering("developer")).toBe(false);
    expect(canReadEngineering("student")).toBe(false);
  });
});

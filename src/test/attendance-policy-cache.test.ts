import { describe, expect, it, vi } from "vitest";

/**
 * getAttendancePolicy (src/lib/attendance/server-policy.ts) normalises the cached value on every read: a policy
 * cached by an older deployment (here without `rfidBusIds`) must not break the checks that read new keys.
 */
const cached = { mode: "ALL", locks: { gps: true, gpsRadiusM: 100, faceId: false, faceIdBusIds: [], rfid: true, dynamicQr: false } };
vi.mock("@/lib/redis", () => ({ getOrFetchWithCache: async () => cached, cacheDel: async () => true }));
vi.mock("@/lib/settings/campus-of", () => ({ resolveCampus: async () => "campus-1" }));
vi.mock("@/lib/settings/transport-settings", () => ({ readTransportSettings: async () => null }));
vi.mock("@/lib/supabaseClient", () => ({ db: {} }));

import { getAttendancePolicy, isRfidOnForBus } from "@/lib/attendance/server-policy";

describe("getAttendancePolicy with a value cached before rfidBusIds existed", () => {
  it("fills the missing list (every bus) instead of failing", async () => {
    const policy = await getAttendancePolicy({ busId: 4 });
    expect(policy?.locks.rfidBusIds).toEqual([]);
    expect(await isRfidOnForBus(4)).toBe(true);
  });
});

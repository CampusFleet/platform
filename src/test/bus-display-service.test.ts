import { beforeEach, describe, expect, it, vi } from "vitest";
import { chain } from "./helpers/supabase-chain";
import { beginDisplaySetup, checkDisplayCode, confirmDisplaySetup, removeDisplay, listBusDisplays } from "@/lib/bus-display/service";
import { busKeyHex, displayToken, sealKeyPair, setupProof } from "@/lib/bus-display/keys";
import { deriveKeyPair, openAuth } from "@/lib/bus-display/hpke";
import { toBase64Url } from "@/lib/bus-display/shared/bytes";
import { HPKE_INFO, decodeEnvelopeContent } from "@/lib/bus-display/shared/protocol";
import * as clock from "@/lib/bus-display/clock";

process.env.BUS_DISPLAY_SECRET = "vitest-service-bus-display-secret-000000000";

const tables: Record<string, any> = {};
const tableErrors: Record<string, any> = {};
const updates: { table: string; values: any }[] = [];
const rpcs: { name: string; args: any }[] = [];
let rpcResult: Record<string, any> = {};
const audits: any[] = [];
const cacheDeleted: string[] = [];

vi.mock("@/lib/supabaseClient", () => ({
  db: {
    from: (table: string) => {
      const c = chain({ data: tables[table] ?? null, error: tableErrors[table] ?? null });
      return new Proxy(c, {
        get(target, prop) {
          if (prop === "update") return (values: any) => (updates.push({ table, values }), target);
          return (target as any)[prop];
        },
      });
    },
    rpc: async (name: string, args: any) => (rpcs.push({ name, args }), { data: rpcResult[name] ?? null, error: null }),
  },
}));
vi.mock("@/lib/redis", () => ({
  redis: null,
  cacheDel: async (k: string) => (cacheDeleted.push(k), true),
  cacheGet: async () => null,
  cacheSet: async () => true,
}));
vi.mock("@/lib/audit/log", () => ({ writeAudit: async (_a: any, e: any) => (audits.push(e), true), actorFromSession: (s: any) => s }));
vi.mock("@/lib/security/campus-scope", () => ({ getCampusFleet: async () => ({ all: false, busOk: (id: number) => id === 41 || id === 42, routeOk: () => true }) }));



const engineer = { userId: "eng-1", role: "transport_engineer", fullName: "Riya Engineer" };
const ID = "6f1c2b9e-3d4a-4b5c-8d7e-9f0a1b2c3d4e";
const pendingRow = (over: Record<string, any> = {}) => ({
  id: ID,
  bus_id: 41,
  status: "PENDING",
  key_version: 3,
  device_mac: "24:6F:28:AA:BB:CC",
  firmware_version: "1.0.0",
  chip: "ESP32",
  clock_offset_ms: 0,
  clock_anchor_offset_ms: 0,
  clock_anchor_at: null,
  created_by: "eng-1",
  created_at: new Date().toISOString(),
  activated_at: null,
  last_checked_at: null,
  last_scan_at: null,
  ...over,
});

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  for (const k of Object.keys(tableErrors)) delete tableErrors[k];
  updates.length = rpcs.length = audits.length = cacheDeleted.length = 0;
  rpcResult = {};
  tables.buses = { id: 41, bus_number: 44, registration_no: "UK07 PA 4521" };
  tables.users = [{ id: "eng-1", full_name: "Riya Engineer", email: "riya@gehu.ac.in" }];
});

describe("begin setup", () => {
  const board = deriveKeyPair(Buffer.alloc(32, 5));
  const device = { protocol: 1, chip: "ESP32", mac: "24:6f:28:aa:bb:cc", publicKey: toBase64Url(board.pk), nonce: toBase64Url(Buffer.alloc(16, 1)), firmwareVersion: "1.0.0" };

  it("seals the bus key to the board", async () => {
    rpcResult.begin_bus_display_setup = [{ display_id: ID, key_version: 3 }];
    const r: any = await beginDisplaySetup(engineer, { busId: 41, device });
    expect(r.ok).toBe(true);
    expect(rpcs[0].args).toMatchObject({ p_bus_id: 41, p_device_mac: "24:6F:28:AA:BB:CC", p_actor: "eng-1" });
    const pt = openAuth({ envelope: Buffer.from(r.envelope, "base64url"), skR: board.sk, pkS: sealKeyPair().pk, info: Buffer.from(HPKE_INFO) });
    const content = decodeEnvelopeContent(pt!)!;
    expect(content).toMatchObject({ busId: 41, keyVersion: 3, busNumber: "44" });
    expect(Buffer.from(content.busKey).toString("hex")).toBe(busKeyHex(41, 3));
  });

  it("refuses buses of other campuses and non-ESP32 boards", async () => {
    expect(await beginDisplaySetup(engineer, { busId: 99, device })).toMatchObject({ ok: false, status: 404 });
    expect(await beginDisplaySetup(engineer, { busId: 41, device: { ...device, chip: "ESP32-S3" } })).toMatchObject({ ok: false, code: "WRONG_CHIP" });
    expect(rpcs).toHaveLength(0);
  });
});

describe("confirm setup", () => {
  const goodProof = () => setupProof(busKeyHex(41, 3), ID, 41, 3).toString("hex");

  it("activates with the right proof and clears the cache", async () => {
    tables.bus_displays = pendingRow();
    rpcResult.activate_bus_display = [{ display_id: ID, bus_id: 41, key_version: 3, replaced_display_id: "old-id" }];
    const r: any = await confirmDisplaySetup(engineer, ID, { proof: goodProof(), deviceTimeMs: Date.now() });
    expect(r).toMatchObject({ ok: true, busNumber: 44, replacedOldDisplay: true });
    expect(cacheDeleted).toContain("bus-display:active:41");
    expect(audits.at(-1).action).toBe("BUS_DISPLAY_SET_UP");
  });

  it("rejects a wrong proof, another engineer's setup and an expired setup", async () => {
    tables.bus_displays = pendingRow();
    expect(await confirmDisplaySetup(engineer, ID, { proof: "00".repeat(16), deviceTimeMs: 1 })).toMatchObject({ status: 400, code: "BAD_PROOF" });
    expect(audits.at(-1).action).toBe("BUS_DISPLAY_SETUP_REJECTED");
    expect(await confirmDisplaySetup({ ...engineer, userId: "eng-2" }, ID, { proof: goodProof(), deviceTimeMs: 1 })).toMatchObject({ status: 404 });
    tables.bus_displays = pendingRow({ created_at: new Date(Date.now() - 16 * 60_000).toISOString() });
    expect(await confirmDisplaySetup(engineer, ID, { proof: goodProof(), deviceTimeMs: 1 })).toMatchObject({ status: 410 });
    expect(rpcs).toHaveLength(0);
  });
});

describe("check a display", () => {
  const code = (block: number, keyVersion = 3) => `cf://b/41?t=${block}&k=${displayToken(busKeyHex(41, keyVersion), 41, block)}`;

  it("measures the clock offset from a USB reading and stores it as the anchor", async () => {
    tables.bus_displays = pendingRow({ status: "ACTIVE" });
    const now = 1795000000000;
    const r: any = await checkDisplayCode(engineer, { code: code(now / 2000), source: "usb", deviceTimeMs: now + 1200, ageMs: 300 }, now);
    expect(r).toMatchObject({ success: true, busNumber: 44, clockOffsetMs: 1500 });
    expect(updates.at(-1)).toMatchObject({ table: "bus_displays", values: { clock_offset_ms: 1500, clock_anchor_offset_ms: 1500 } });
  });

  it("tells an old key and a far-off clock apart", async () => {
    tables.bus_displays = pendingRow({ status: "ACTIVE" });
    const now = 1795000000000;
    expect(await checkDisplayCode(engineer, { code: code(now / 2000, 2), source: "camera" }, now)).toMatchObject({ success: false, code: "WRONG_KEY" });
    expect(await checkDisplayCode(engineer, { code: code(now / 2000 - 100), source: "camera" }, now)).toMatchObject({ success: false, code: "CLOCK_OFF" });
    expect(await checkDisplayCode(engineer, { code: "cf://b/41?t=1&k=XYZ", source: "camera" }, now)).toMatchObject({ success: false, code: "INVALID_CODE" });
    expect(await checkDisplayCode(engineer, { code: "cf://b/7?t=897500000&k=ABCDEF0123456789", source: "camera" }, now)).toMatchObject({ success: false, code: "NO_DISPLAY" });
  });
});

describe("remove and list", () => {
  it("revokes and clears the cache", async () => {
    tables.bus_displays = pendingRow({ status: "ACTIVE" });
    expect(await removeDisplay(engineer, ID)).toEqual({ ok: true });
    expect(updates.at(-1)).toMatchObject({ values: { status: "REVOKED", revoke_reason: "REMOVED" } });
    expect(audits.at(-1).action).toBe("BUS_DISPLAY_REMOVED");
  });

  it("lists only the engineer's buses", async () => {
    tables.buses = [
      { id: 41, bus_number: 44, registration_no: "A" },
      { id: 7, bus_number: 7, registration_no: "B" },
    ];
    tables.bus_displays = [pendingRow({ status: "ACTIVE", activated_at: new Date().toISOString() })];
    const { rows, tableReady } = await listBusDisplays(engineer);
    expect(tableReady).toBe(true);
    expect(rows.map((r) => r.busId)).toEqual([41]);
    expect(rows[0].display).toMatchObject({ status: "ACTIVE", keyVersion: 3, setUpBy: "Riya Engineer" });
  });
});

describe("before the migration is applied", () => {
  it("lists the buses without displays and says the table is not ready", async () => {
    tables.buses = [{ id: 41, bus_number: 44, registration_no: "A" }];
    tableErrors.bus_displays = { message: 'relation "public.bus_displays" does not exist' };
    const { rows, tableReady } = await listBusDisplays(engineer);
    expect(tableReady).toBe(false);
    expect(rows).toEqual([{ busId: 41, busNumber: 44, registrationNo: "A", display: null }]);
  });
});

describe("clock rules", () => {
  it("accepts ±2 steps around the display's clock", () => {
    const now = 1795000000000;
    expect(clock.STUDENT_TOLERANCE_STEPS).toBe(2);
    expect(clock.inStudentWindow(now / 2000 + 2, now, 0)).toBe(true);
    expect(clock.inStudentWindow(now / 2000 - 2, now, 0)).toBe(true);
    expect(clock.inStudentWindow(now / 2000 + 3, now, 0)).toBe(false);
    expect(clock.inStudentWindow(now / 2000 - 3, now, 0)).toBe(false);
    expect(clock.inStudentWindow(now / 2000 + 10, now, 20_000)).toBe(true);
  });

  it("student scans move the offset slowly and never past the drift a DS3231 can have", () => {
    const anchorAt = 1795000000000;
    let offset = 0;
    for (let i = 0; i < 500; i++) offset = clock.learnOffset({ offsetMs: offset, anchorOffsetMs: 0, anchorAtMs: anchorAt, nowMs: anchorAt + 3600_000, seenMs: -6000 });
    expect(offset).toBeGreaterThanOrEqual(-2017); // 2 s + 0.4 s/day after one hour
    const tenDays = anchorAt + 10 * 86_400_000;
    expect(clock.learnOffset({ offsetMs: 0, anchorOffsetMs: 0, anchorAtMs: anchorAt, nowMs: tenDays, seenMs: 1000 })).toBe(100);
    expect(clock.driftAllowanceMs(anchorAt, anchorAt + 365 * 86_400_000)).toBe(clock.MAX_LEARNED_SHIFT_MS);
  });

  it("asks for a clock check after 30 days", () => {
    const now = Date.parse("2027-03-01T00:00:00Z");
    expect(clock.needsClockCheck("2027-01-15T00:00:00Z", null, now)).toBe(true);
    expect(clock.needsClockCheck(null, "2027-02-20T00:00:00Z", now)).toBe(false);
  });
});

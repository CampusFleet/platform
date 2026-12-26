import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * "Installed", "on" and "live" (docs/DEVICE_SETUP_SPLIT.md): installed.ts reads gate_devices / bus_displays,
 * isRfidLiveForBus / isDoorDisplayLiveForBus = installed AND on, false when the setting or device table can't be read.
 */

const tables: Record<string, any[]> = {};
const broken = { tables: new Set<string>() };
function builder(table: string) {
  const filters: ((r: any) => boolean)[] = [];
  const b: any = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => String(r[c]) === String(v)), b),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.map(String).includes(String(r[c]))), b),
    limit: () => b,
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(
        broken.tables.has(table) ? { data: null, error: { message: "down" } } : { data: (tables[table] || []).filter((r) => filters.every((f) => f(r))), error: null }
      ).then(resolve, reject),
  };
  return b;
}
vi.mock("@/lib/supabaseClient", () => ({ db: { from: (t: string) => builder(t) }, supabaseAdmin: { from: (t: string) => builder(t) } }));
vi.mock("@/lib/redis", () => ({
  cacheGet: vi.fn(async () => null),
  cacheSet: vi.fn(async () => true),
  cacheDel: vi.fn(async () => true),
  getOrFetchWithCache: vi.fn(async (o: any) => o.fetchFn()),
}));
const display = { fitted: new Set<number>() };
vi.mock("@/lib/bus-display/verify", () => ({ hasActiveDisplay: vi.fn(async (b: unknown) => display.fitted.has(Number(b))) }));
vi.mock("@/lib/settings/campus-of", () => ({ resolveCampus: vi.fn(async () => "c1") }));
const settings = { row: null as null | { attendance_mode: string; validation_locks: unknown }, fail: false };
vi.mock("@/lib/settings/transport-settings", () => ({
  readTransportSettings: vi.fn(async () => {
    if (settings.fail) throw new Error("down");
    return settings.row;
  }),
}));

import { hasActiveReader, installedDisplayBusIds, installedReaderBusIds } from "@/lib/devices/installed";
import { isDoorDisplayLiveForBus, isRfidLiveForBus } from "@/lib/attendance/server-policy";

const locks = (rfid: boolean, dynamicQr: boolean) => ({ attendance_mode: "ALL", validation_locks: { gps: true, faceId: false, rfid, rfidBusIds: [], dynamicQr, dynamicQrBusIds: [] } });

beforeEach(() => {
  broken.tables.clear();
  tables.buses = [
    { id: 44, campus_id: "c1" },
    { id: 45, campus_id: "c1" },
    { id: 90, campus_id: "c2" },
  ];
  tables.gate_devices = [
    { bus_id: 44, kind: "ESP32_RFID", revoked_at: null },
    { bus_id: 45, kind: "ESP32_RFID", revoked_at: "2026-12-01T00:00:00Z" },
    { bus_id: 45, kind: "ESP32_CAM", revoked_at: null },
    { bus_id: 90, kind: "ESP32_RFID", revoked_at: null },
  ];
  tables.bus_displays = [
    { bus_id: 45, status: "ACTIVE" },
    { bus_id: 44, status: "REVOKED" },
  ];
  display.fitted = new Set([45]);
  settings.row = locks(true, true);
  settings.fail = false;
});

describe("installed devices", () => {
  it("readers: ESP32_RFID, not revoked, this campus only", async () => {
    expect(await installedReaderBusIds("c1")).toEqual(new Set([44]));
    expect(await hasActiveReader(44)).toBe(true);
    expect(await hasActiveReader(45)).toBe(false);
    expect(await hasActiveReader("x")).toBe(false);
  });
  it("displays: ACTIVE only", async () => {
    expect(await installedDisplayBusIds("c1")).toEqual(new Set([45]));
  });
  it("table errors → nothing installed", async () => {
    broken.tables.add("gate_devices");
    broken.tables.add("bus_displays");
    expect(await installedReaderBusIds("c1")).toEqual(new Set());
    expect(await installedDisplayBusIds("c1")).toEqual(new Set());
    expect(await hasActiveReader(44)).toBe(false);
  });
});

describe("live = installed AND on", () => {
  it("RFID: four combinations", async () => {
    settings.row = locks(true, false);
    expect(await isRfidLiveForBus(44)).toBe(true); // installed, on
    expect(await isRfidLiveForBus(45)).toBe(false); // not installed, on
    settings.row = locks(false, false);
    expect(await isRfidLiveForBus(44)).toBe(false); // installed, off
    expect(await isRfidLiveForBus(45)).toBe(false); // not installed, off
  });
  it("door display: four combinations", async () => {
    settings.row = locks(false, true);
    expect(await isDoorDisplayLiveForBus(45)).toBe(true);
    expect(await isDoorDisplayLiveForBus(44)).toBe(false);
    settings.row = locks(false, false);
    expect(await isDoorDisplayLiveForBus(45)).toBe(false);
    expect(await isDoorDisplayLiveForBus(44)).toBe(false);
  });
  it("bus list: only the picked buses are on", async () => {
    settings.row = { attendance_mode: "ALL", validation_locks: { gps: true, rfid: true, rfidBusIds: [45], dynamicQr: false } };
    expect(await isRfidLiveForBus(44)).toBe(false);
  });
  it("unreadable or missing settings → false", async () => {
    settings.row = null;
    expect(await isRfidLiveForBus(44)).toBe(false);
    expect(await isDoorDisplayLiveForBus(45)).toBe(false);
    settings.fail = true;
    expect(await isRfidLiveForBus(44)).toBe(false);
    expect(await isDoorDisplayLiveForBus(45)).toBe(false);
  });
  it("no bus → false", async () => {
    expect(await isRfidLiveForBus(null)).toBe(false);
    expect(await isDoorDisplayLiveForBus(undefined)).toBe(false);
  });
});

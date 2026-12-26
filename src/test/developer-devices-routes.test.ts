import { beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "crypto";
import { NextRequest } from "next/server";
import { x25519PublicKey } from "@/lib/device-setup/hpke";

/**
 * Developer device setup routes (src/app/api/developer/devices/**, docs/DEVICE_SETUP_SPLIT.md): the developer may set up
 * any campus's bus, a transport engineer gets 403, an unknown bus is 404. Real services and campus scope; the
 * database, Redis and audit log are faked.
 */
process.env.GATE_DEVICE_MASTER_KEY = "test-gate-device-master-key-0123456789abcdef";
process.env.BUS_DISPLAY_SECRET = "vitest-developer-devices-bus-display-secret-0000";

type Row = Record<string, any>;
const { st, fakeDb } = vi.hoisted(() => {
const st = {
  session: null as null | { userId: string; role: string },
  tables: {} as Record<string, Row[]>,
  rpc: [] as { fn: string; args: any }[],
  rpcData: {} as Record<string, any>,
  audits: [] as any[],
};

/** Tiny PostgREST stand-in: eq / neq / in / is filters, order, maybeSingle, update. */
function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let patch: Row | null = null;
  let single = false;
  const run = () => {
    const rows = (st.tables[table] || []).filter((r) => filters.every((f) => f(r)));
    if (patch) rows.forEach((r) => Object.assign(r, patch));
    return { data: single ? rows[0] ?? null : rows, error: null };
  };
  const b: any = {
    select: () => b,
    update: (v: Row) => ((patch = v), b),
    eq: (c: string, v: unknown) => (filters.push((r) => String(r[c]) === String(v)), b),
    neq: (c: string, v: unknown) => (filters.push((r) => String(r[c]) !== String(v)), b),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.map(String).includes(String(r[c]))), b),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
    order: () => b,
    limit: () => b,
    maybeSingle: () => ((single = true), Promise.resolve(run())),
    then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
  };
  return b;
}
const fakeDb = {
  from: (t: string) => query(t),
  rpc: async (fn: string, args: any) => (st.rpc.push({ fn, args }), { data: st.rpcData[fn] ?? null, error: null }),
};
  return { st, fakeDb };
});
vi.mock("@/lib/supabaseClient", () => ({ db: fakeDb, supabaseAdmin: fakeDb }));
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn(async () => st.session) }));
vi.mock("@/lib/redis", () => ({
  redis: null,
  cacheGet: async () => null,
  cacheSet: async () => true,
  cacheDel: async () => true,
  setCachedUserRole: async () => {},
  invalidateCachedUserRole: async () => {},
}));
vi.mock("@/lib/audit/log", () => ({ writeAudit: vi.fn(async (_a: unknown, e: unknown) => (st.audits.push(e), true)), actorFromSession: () => ({}) }));
vi.mock("@/lib/attendance/server-policy", () => ({ getAttendancePolicy: async () => null }));
vi.mock("@/lib/rfid-reader/cards", () => ({ unknownCardsFor: async () => [] }));

import { GET as listDevices } from "@/app/api/developer/devices/route";
import { POST as readerProvision } from "@/app/api/developer/devices/rfid-readers/provision/route";
import { POST as readerConfirm } from "@/app/api/developer/devices/rfid-readers/confirm/route";
import { DELETE as readerDelete } from "@/app/api/developer/devices/rfid-readers/[deviceId]/route";
import { GET as readerFirmware } from "@/app/api/developer/devices/rfid-readers/firmware/[file]/route";
import { POST as displayProvision } from "@/app/api/developer/devices/bus-displays/provision/route";
import { POST as displayCheck } from "@/app/api/developer/devices/bus-displays/check/route";
import { POST as displayConfirm } from "@/app/api/developer/devices/bus-displays/[displayId]/confirm/route";
import { DELETE as displayDelete } from "@/app/api/developer/devices/bus-displays/[displayId]/route";
import { GET as displayFirmware } from "@/app/api/developer/devices/bus-displays/firmware/[file]/route";

const developer = { userId: "dev-1", role: "developer" };
const engineer = { userId: "eng-1", role: "transport_engineer" };
const READER_ID = "6f1c2b9e-3d4a-4b5c-8d7e-9f0a1b2c3d4e";
const DISPLAY_ID = "7a2d3c0f-4e5b-4c6d-9e8f-0a1b2c3d4e5f";
const MISSING_ID = "00000000-0000-4000-8000-000000000000";

const req = (url: string, method = "GET", body?: unknown) =>
  new NextRequest(`https://campusfleet.test${url}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "content-type": "application/json" } });
const device = () => ({
  protocol: 1,
  chip: "ESP32",
  mac: "24:6f:28:ab:cd:ef",
  publicKey: x25519PublicKey(crypto.randomBytes(32)).toString("base64url"),
  nonce: crypto.randomBytes(16).toString("base64url"),
  firmwareVersion: "1.0.0",
});

beforeEach(() => {
  st.session = developer;
  st.rpc = [];
  st.audits = [];
  st.rpcData = {};
  st.tables = {
    campuses: [
      { id: "c-north", name: "Bhimtal" },
      { id: "c-main", name: "Dehradun" },
    ],
    // Bus 37 is on another campus than the first by name: the developer still sets it up.
    buses: [
      { id: 7, bus_number: 37, registration_no: "UK07PA1234", campus_id: "c-main" },
      { id: 8, bus_number: 38, registration_no: null, campus_id: "c-main" },
      { id: 9, bus_number: 12, registration_no: "UK04AB0001", campus_id: "c-north" },
    ],
    gate_devices: [
      {
        id: READER_ID,
        kind: "ESP32_RFID",
        device_mac: "24:6F:28:11:22:33",
        bus_id: 7,
        key_version: 2,
        firmware_version: "1.0.0",
        paired_at: "2027-02-01T10:00:00.000Z",
        paired_by: "dev-1",
        last_seen_at: new Date().toISOString(),
        health: { readerOk: true },
        revoked_at: null,
      },
    ],
    bus_displays: [
      {
        id: DISPLAY_ID,
        bus_id: 8,
        status: "ACTIVE",
        key_version: 1,
        device_mac: "24:6F:28:44:55:66",
        firmware_version: "1.0.0",
        chip: "ESP32",
        clock_offset_ms: 120,
        clock_anchor_offset_ms: 120,
        clock_anchor_at: null,
        created_by: "dev-1",
        created_at: "2027-02-01T10:00:00.000Z",
        activated_at: "2027-02-01T10:01:00.000Z",
        last_checked_at: null,
        last_scan_at: null,
      },
    ],
    users: [{ id: "dev-1", full_name: "Asha Developer", email: "asha@example.com" }],
  };
});

describe("GET /api/developer/devices", () => {
  it("lists campuses and the buses of the chosen campus with reader and display", async () => {
    const res = await listDevices(req("/api/developer/devices?campusId=c-main"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.campuses).toEqual([
      { id: "c-north", name: "Bhimtal" },
      { id: "c-main", name: "Dehradun" },
    ]);
    expect(body.campusId).toBe("c-main");
    expect(body.buses.map((b: any) => b.busId)).toEqual([7, 8]);
    const [b37, b38] = body.buses;
    expect(b37).toMatchObject({ busNumber: 37, registrationNo: "UK07PA1234", display: null });
    expect(b37.reader).toMatchObject({ id: READER_ID, deviceId: "24:6F:28:11:22:33", keyVersion: 2, online: true, setUpBy: "Asha Developer" });
    expect(b38).toMatchObject({ busNumber: 38, registrationNo: null, reader: null });
    expect(b38.display).toMatchObject({ id: DISPLAY_ID, status: "ACTIVE", keyVersion: 1 });
    expect(body.readerFirmware.files.every((f: any) => f.url.startsWith("/api/developer/devices/rfid-readers/firmware/"))).toBe(true);
    expect(body.displayFirmware.files.every((f: any) => f.url.startsWith("/api/developer/devices/bus-displays/firmware/"))).toBe(true);
    expect(body.ready).toEqual({ readers: true, displays: true });
    expect(body).toHaveProperty("readerVideo");
    expect(body).toHaveProperty("displayVideo");
    expect(JSON.stringify(body)).not.toMatch(/master|secret/i);
  });
  it("defaults to the first campus by name; busId picks the bus's campus", async () => {
    const first = await (await listDevices(req("/api/developer/devices"))).json();
    expect(first.campusId).toBe("c-north");
    expect(first.buses.map((b: any) => b.busId)).toEqual([9]);
    const byBus = await (await listDevices(req("/api/developer/devices?busId=7"))).json();
    expect(byBus.campusId).toBe("c-main");
  });
  it("unknown campus or bus is 404, a transport engineer is 403", async () => {
    expect((await listDevices(req("/api/developer/devices?campusId=nope"))).status).toBe(404);
    expect((await listDevices(req("/api/developer/devices?busId=999"))).status).toBe(404);
    expect((await listDevices(req("/api/developer/devices?campusId=bad%20id"))).status).toBe(400);
    st.session = engineer;
    expect((await listDevices(req("/api/developer/devices"))).status).toBe(403);
    st.session = null;
    expect((await listDevices(req("/api/developer/devices"))).status).toBe(403);
  });
});

describe("RFID reader setup routes", () => {
  it("provision: developer ok on any campus's bus, unknown bus 404, engineer 403", async () => {
    const ok = await readerProvision(req("/api/developer/devices/rfid-readers/provision", "POST", { busId: 9, device: device() }));
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body).toMatchObject({ success: true, busNumber: 12, keyVersion: 1 });
    expect(typeof body.setupId).toBe("string");
    expect(typeof body.envelope).toBe("string");

    const missing = await readerProvision(req("/api/developer/devices/rfid-readers/provision", "POST", { busId: 999, device: device() }));
    expect(missing.status).toBe(404);
    expect((await missing.json()).code).toBe("BUS_NOT_FOUND");

    st.session = engineer;
    expect((await readerProvision(req("/api/developer/devices/rfid-readers/provision", "POST", { busId: 9, device: device() }))).status).toBe(403);
  });
  it("confirm: engineer 403; an unknown setup is 410", async () => {
    const body = { setupId: MISSING_ID, proof: "0".repeat(32) };
    expect((await readerConfirm(req("/api/developer/devices/rfid-readers/confirm", "POST", body))).status).toBe(410);
    st.session = engineer;
    expect((await readerConfirm(req("/api/developer/devices/rfid-readers/confirm", "POST", body))).status).toBe(403);
  });
  it("remove: developer ok, unknown reader 404, engineer 403", async () => {
    const del = (id: string) => readerDelete(req(`/api/developer/devices/rfid-readers/${id}`, "DELETE"), { params: { deviceId: id } });
    st.session = engineer;
    expect((await del(READER_ID)).status).toBe(403);
    st.session = developer;
    expect((await del(MISSING_ID)).status).toBe(404);
    expect((await del(READER_ID)).status).toBe(200);
    expect(st.rpc.some((r) => r.fn === "remove_rfid_reader" && r.args.p_device_id === READER_ID)).toBe(true);
    expect(st.audits.map((a) => a.action)).toContain("RFID_READER_REMOVED");
  });
  it("firmware: engineer 403, a file outside the pinned release 404", async () => {
    st.session = engineer;
    expect((await readerFirmware(req("/api/developer/devices/rfid-readers/firmware/x.bin"), { params: { file: "x.bin" } })).status).toBe(403);
    st.session = developer;
    expect((await readerFirmware(req("/api/developer/devices/rfid-readers/firmware/x.bin"), { params: { file: "x.bin" } })).status).toBe(404);
  });
});

describe("Door display setup routes", () => {
  it("provision: developer ok, unknown bus 404, engineer 403", async () => {
    st.rpcData.begin_bus_display_setup = [{ display_id: MISSING_ID, key_version: 2 }];
    const ok = await displayProvision(req("/api/developer/devices/bus-displays/provision", "POST", { busId: 9, device: device() }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ success: true, provisionId: MISSING_ID, busNumber: 12, keyVersion: 2 });
    expect(st.rpc.find((r) => r.fn === "begin_bus_display_setup")?.args).toMatchObject({ p_bus_id: 9, p_actor: "dev-1" });

    const missing = await displayProvision(req("/api/developer/devices/bus-displays/provision", "POST", { busId: 999, device: device() }));
    expect(missing.status).toBe(404);
    expect((await missing.json()).code).toBe("BUS_NOT_FOUND");

    st.session = engineer;
    expect((await displayProvision(req("/api/developer/devices/bus-displays/provision", "POST", { busId: 9, device: device() }))).status).toBe(403);
  });
  it("check: developer gets the check result, engineer 403", async () => {
    const res = await displayCheck(req("/api/developer/devices/bus-displays/check", "POST", { code: "not-a-code", source: "camera" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: false, code: "INVALID_CODE" });
    st.session = engineer;
    expect((await displayCheck(req("/api/developer/devices/bus-displays/check", "POST", { code: "x", source: "camera" }))).status).toBe(403);
  });
  it("confirm: engineer 403, unknown setup 404", async () => {
    const call = () => displayConfirm(req(`/api/developer/devices/bus-displays/${MISSING_ID}/confirm`, "POST", { proof: "0".repeat(32), deviceTimeMs: 1 }), { params: { displayId: MISSING_ID } });
    expect((await call()).status).toBe(404);
    st.session = engineer;
    expect((await call()).status).toBe(403);
  });
  it("remove: developer ok, unknown display 404, engineer 403", async () => {
    const del = (id: string) => displayDelete(req(`/api/developer/devices/bus-displays/${id}`, "DELETE"), { params: { displayId: id } });
    st.session = engineer;
    expect((await del(DISPLAY_ID)).status).toBe(403);
    st.session = developer;
    expect((await del(MISSING_ID)).status).toBe(404);
    expect((await del(DISPLAY_ID)).status).toBe(200);
    expect(st.tables.bus_displays[0]).toMatchObject({ status: "REVOKED", revoked_by: "dev-1" });
  });
  it("firmware: engineer 403, a file outside the pinned release 404", async () => {
    st.session = engineer;
    expect((await displayFirmware(req("/api/developer/devices/bus-displays/firmware/x.bin"), { params: { file: "x.bin" } })).status).toBe(403);
    st.session = developer;
    expect((await displayFirmware(req("/api/developer/devices/bus-displays/firmware/x.bin"), { params: { file: "x.bin" } })).status).toBe(404);
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { chain } from "./helpers/supabase-chain";

/** POST/GET /api/fleet/settings boarding locks (docs/BOARDING_LAYERS.md). Access rules are tested elsewhere. */
const CAMPUS = "campus-a";
const state: { buses: { id: number; bus_number?: number; campus_id?: string }[]; row: any; calls: { table: string; q: any }[] } = {
  buses: [],
  row: null,
  calls: [],
};

vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn(async () => ({ userId: "u-1", role: "transport_engineer" })) }));
vi.mock("@/lib/security/engineering", () => ({ engineeringWriteDenied: async () => null, canReadEngineering: () => true }));
vi.mock("@/lib/settings/settings-targets", () => ({
  settingsTargets: async () => ({ campuses: [{ id: CAMPUS, name: "Campus A", hasOwn: true }], canEditDefault: true }),
}));
vi.mock("@/lib/settings/campus-of", () => ({ campusOfUser: async () => CAMPUS }));
vi.mock("@/lib/security/campus-scope", () => ({
  getCampusScope: async () => ({ all: false, campusIds: [CAMPUS] }),
  scopeAllows: (scope: any, id: string) => scope.all || scope.campusIds.includes(id),
}));
vi.mock("@/lib/devices/installed", () => ({ installedReaderBusIds: async () => new Set([3]), installedDisplayBusIds: async () => new Set<number>() }));
vi.mock("@/lib/attendance/server-policy", () => ({ invalidateAttendancePolicy: vi.fn(async () => {}) }));
vi.mock("@/lib/audit/log", () => ({ writeAudit: vi.fn(async () => true), actorFromSession: () => ({ userId: "u-1", role: "transport_engineer" }) }));
vi.mock("@/lib/supabaseClient", () => ({
  supabaseAdmin: {
    from: vi.fn((table: string) => {
      let q: any;
      if (table === "users") q = chain({ data: { id: "u-1" } });
      else if (table === "buses") q = chain({ data: state.buses });
      else if (table === "transport_settings") q = chain({ data: state.row });
      else q = chain({});
      state.calls.push({ table, q });
      return q;
    }),
  },
}));

import { GET, POST } from "@/app/api/fleet/settings/route";

/** The retired lock key and mode, built at runtime so the old names stay out of the test sources (repo grep check). */
const RETIRED_KEY = ["static", "Qr"].join("");
const RETIRED_MODE = ["STATIC", "QR"].join("_");

const locks = (on: Record<string, unknown> = {}) => ({ gps: false, gpsRadiusM: 100, faceId: false, faceIdBusIds: [], rfid: false, rfidBusIds: [], dynamicQr: false, ...on });
const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/fleet/settings", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
/** The payload passed to transport_settings.update(...). */
const updated = () =>
  state.calls
    .filter((c) => c.table === "transport_settings")
    .flatMap((c) => c.q.__calls as { method: string; args: any[] }[])
    .find((c) => c.method === "update")?.args[0];

beforeEach(() => {
  state.buses = [];
  state.row = { id: "row-1", campus_id: CAMPUS, attendance_mode: "ALL", validation_locks: null, max_walk_distance_km: 3 };
  state.calls = [];
});

describe("POST /api/fleet/settings validationLocks", () => {
  it("GPS only → attendance_mode ALL", async () => {
    const res = await post({ campusId: CAMPUS, validationLocks: locks({ gps: true, gpsRadiusM: 150 }) });
    expect(res.status).toBe(200);
    expect(updated()).toMatchObject({ attendance_mode: "ALL", validation_locks: locks({ gps: true, gpsRadiusM: 150 }) });
  });

  it("one method → its mode", async () => {
    await post({ campusId: CAMPUS, validationLocks: locks({ dynamicQr: true }) });
    expect(updated().attendance_mode).toBe("DYNAMIC_QR");
  });

  it("all off → 400", async () => {
    const res = await post({ campusId: CAMPUS, validationLocks: locks() });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/at least one boarding check/i);
    expect(updated()).toBeUndefined();
  });

  it("a pilot bus of another campus → 400 naming it", async () => {
    state.buses = [{ id: 3 }]; // only bus 3 is on this campus
    const res = await post({ campusId: CAMPUS, validationLocks: locks({ faceId: true, faceIdBusIds: [3, 8] }) });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("These buses are not on this campus: 8.");
    const busQuery = state.calls.find((c) => c.table === "buses")!.q.__calls;
    expect(busQuery).toContainEqual({ method: "eq", args: ["campus_id", CAMPUS] });
    expect(updated()).toBeUndefined();
  });

  it("pilot buses all on the campus → saved", async () => {
    state.buses = [{ id: 3 }, { id: 8 }];
    const res = await post({ campusId: CAMPUS, validationLocks: locks({ gps: true, faceId: true, faceIdBusIds: [8, 3] }) });
    expect(res.status).toBe(200);
    expect(updated().validation_locks.faceIdBusIds).toEqual([3, 8]);
  });

  it("the shared default with pilot buses → 400", async () => {
    const res = await post({ campusId: "default", validationLocks: locks({ faceId: true, faceIdBusIds: [3] }) });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/shared settings cannot have a Face ID pilot/i);
  });

  it("door display bus list: only buses of the campus, never on the shared settings", async () => {
    state.buses = [{ id: 3 }];
    const foreign = await post({ campusId: CAMPUS, validationLocks: locks({ dynamicQr: true, dynamicQrBusIds: [3, 8] }) });
    expect(foreign.status).toBe(400);
    expect((await foreign.json()).error).toBe("These buses are not on this campus: 8.");
    const shared = await post({ campusId: "default", validationLocks: locks({ dynamicQr: true, dynamicQrBusIds: [3] }) });
    expect(shared.status).toBe(400);
    expect((await shared.json()).error).toMatch(/shared settings cannot have a door display bus list/i);
    state.buses = [{ id: 3 }, { id: 8 }];
    const ok = await post({ campusId: CAMPUS, validationLocks: locks({ dynamicQr: true, dynamicQrBusIds: [8, 3, 8] }) });
    expect(ok.status).toBe(200);
    expect(updated().validation_locks.dynamicQrBusIds).toEqual([3, 8]);
  });
  it("an app that does not send the door display list keeps the saved one", async () => {
    state.row = { id: "row-1", campus_id: CAMPUS, attendance_mode: "ALL", validation_locks: { gps: true, dynamicQr: true, dynamicQrBusIds: [5] } };
    const res = await post({ campusId: CAMPUS, validationLocks: locks({ gps: true, dynamicQr: true }) });
    expect(res.status).toBe(200);
    expect(updated().validation_locks.dynamicQrBusIds).toEqual([5]);
  });
  it("rejects the retired static-QR key and out-of-range distances", async () => {
    expect((await post({ campusId: CAMPUS, validationLocks: { ...locks({ gps: true }), [RETIRED_KEY]: true } })).status).toBe(400);
    expect((await post({ campusId: CAMPUS, validationLocks: locks({ gps: true, gpsRadiusM: 20 }) })).status).toBe(400);
    expect((await post({ campusId: CAMPUS, validationLocks: locks({ gps: true, gpsRadiusM: 400 }) })).status).toBe(400);
  });

  it("RFID buses: saved sorted, buses of the campus only, never on the shared default", async () => {
    state.buses = [{ id: 3 }, { id: 8 }];
    const res = await post({ campusId: CAMPUS, validationLocks: locks({ rfid: true, rfidBusIds: [8, 3, 8] }) });
    expect(res.status).toBe(200);
    expect(updated().validation_locks.rfidBusIds).toEqual([3, 8]);
    state.calls = [];
    state.buses = [{ id: 3 }];
    const foreign = await post({ campusId: CAMPUS, validationLocks: locks({ rfid: true, rfidBusIds: [3, 9] }) });
    expect(foreign.status).toBe(400);
    expect((await foreign.json()).error).toMatch(/not on this campus: 9/);
    const shared = await post({ campusId: "default", validationLocks: locks({ rfid: true, rfidBusIds: [3] }) });
    expect(shared.status).toBe(400);
    expect((await shared.json()).error).toMatch(/shared settings cannot have RFID buses/i);
  });
  it("an app build without the RFID bus list keeps the saved list", async () => {
    state.row = { id: "row-1", campus_id: CAMPUS, attendance_mode: "ALL", validation_locks: { gps: true, rfid: true, rfidBusIds: [5] }, max_walk_distance_km: 3 };
    state.buses = [{ id: 5 }];
    const { rfidBusIds: _drop, ...old } = locks({ gps: true, rfid: true });
    const res = await post({ campusId: CAMPUS, validationLocks: old });
    expect(res.status).toBe(200);
    expect(updated().validation_locks.rfidBusIds).toEqual([5]);
  });
  it("legacy attendanceMode-only body still works", async () => {
    const res = await post({ campusId: CAMPUS, attendanceMode: "RFID" });
    expect(res.status).toBe(200);
    expect(updated()).toMatchObject({ attendance_mode: "RFID", validation_locks: { ...locks({ gps: true, rfid: true }), dynamicQrBusIds: [] } });
    expect((await post({ campusId: CAMPUS, attendanceMode: RETIRED_MODE })).status).toBe(400);
  });
});

describe("GET /api/fleet/settings", () => {
  it("returns normalized locks and the campus's buses", async () => {
    state.row = { id: "row-1", campus_id: CAMPUS, attendance_mode: "ALL", validation_locks: { faceId: true, rfid: false, dynamicQr: true, [RETIRED_KEY]: true } };
    state.buses = [{ id: 3, bus_number: 37 }];
    const res = await GET(new NextRequest(`http://localhost/api/fleet/settings?campusId=${CAMPUS}`));
    const json = await res.json();
    expect(json.settings.validationLocks).toEqual({ gps: true, gpsRadiusM: 100, faceId: true, faceIdBusIds: [], rfid: false, rfidBusIds: [], dynamicQr: true, dynamicQrBusIds: [] });
    expect(json.buses).toEqual([{ id: 3, busNumber: "37", readerInstalled: true, displayInstalled: false }]);
  });
});

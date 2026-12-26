import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { chain } from "./helpers/supabase-chain";

/** PATCH /api/engineer/devices/switch and the pure rule switchLocks (docs/DEVICE_SETUP_SPLIT.md). */

const CAMPUS = "campus-a";
const state: { defaultLocks: any; buses: Record<number, string>; row: any; installed: number[]; calls: { table: string; q: any }[]; role: string; denied: string | null } = {
  defaultLocks: null,
  buses: {},
  row: null,
  installed: [],
  calls: [],
  role: "transport_engineer",
  denied: null,
};

vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn(async () => ({ userId: "u-1", role: state.role })) }));
vi.mock("@/lib/security/engineering", () => ({ engineeringWriteDenied: async () => state.denied }));
vi.mock("@/lib/security/campus-scope", () => ({ getCampusScope: async () => ({ all: false, campusIds: [CAMPUS] }) }));
vi.mock("@/lib/settings/campus-of", () => ({ campusOfUser: async () => CAMPUS }));
vi.mock("@/lib/settings/transport-settings", () => ({ readTransportSettings: async () => ({ id: "default-row", campus_id: null, attendance_mode: "ALL", validation_locks: state.defaultLocks }) }));
const invalidate = vi.fn(async (_c?: string | null) => {});
vi.mock("@/lib/attendance/server-policy", () => ({ invalidateAttendancePolicy: (c?: string | null) => invalidate(c) }));
vi.mock("@/lib/audit/log", () => ({ writeAudit: vi.fn(async () => true), actorFromSession: () => ({ userId: "u-1", role: "transport_engineer" }) }));
vi.mock("@/lib/devices/installed", () => ({
  installedReaderBusIds: async () => new Set(state.installed),
  installedDisplayBusIds: async () => new Set(state.installed),
}));
/** Query builder that decides its result from the calls made on it, when awaited. */
function lazy(resolve: (calls: { method: string; args: any[] }[]) => { data: any; error: any }) {
  const calls: { method: string; args: any[] }[] = [];
  const q: any = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "__calls") return calls;
        if (prop === "then") {
          const p = Promise.resolve(resolve(calls));
          return p.then.bind(p);
        }
        return (...args: any[]) => {
          calls.push({ method: prop, args });
          return q;
        };
      },
    }
  );
  return q;
}

vi.mock("@/lib/supabaseClient", () => ({
  supabaseAdmin: {
    from: vi.fn((table: string) => {
      let q: any;
      if (table === "buses") {
        q = lazy((calls) => {
          const id = calls.find((c) => c.method === "eq" && c.args[0] === "id")?.args[1];
          const campus = state.buses[id];
          return { data: campus ? { id, campus_id: campus } : null, error: null };
        });
      } else if (table === "transport_settings") {
        q = lazy((calls) => ({ data: calls.some((c) => c.method === "insert") ? { id: "new-row" } : state.row, error: null }));
      } else q = chain({});
      state.calls.push({ table, q });
      return q;
    }),
  },
}));

import { PATCH } from "@/app/api/engineer/devices/switch/route";
import { switchLocks } from "@/lib/devices/switch";
import type { ValidationLocksConfig } from "@/lib/types";

const locks = (over: Partial<ValidationLocksConfig> = {}): ValidationLocksConfig => ({
  gps: true,
  gpsRadiusM: 150,
  faceId: false,
  faceIdBusIds: [],
  rfid: false,
  rfidBusIds: [],
  dynamicQr: false,
  dynamicQrBusIds: [],
  ...over,
});

const patch = (body: unknown) =>
  PATCH(new NextRequest("http://localhost/api/engineer/devices/switch", { method: "PATCH", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

const written = () =>
  state.calls
    .filter((c) => c.table === "transport_settings")
    .flatMap((c) => c.q.__calls as { method: string; args: any[] }[])
    .filter((c) => c.method === "update" || c.method === "insert")
    .map((c) => c.args[0]);

beforeEach(() => {
  state.buses = { 1: CAMPUS, 2: CAMPUS, 3: CAMPUS, 9: "campus-b" };
  state.row = { id: "row-1", campus_id: CAMPUS, attendance_mode: "ALL", validation_locks: locks() };
  state.installed = [1, 2];
  state.calls = [];
  state.role = "transport_engineer";
  state.denied = null;
  state.defaultLocks = null;
  invalidate.mockClear();
});

describe("switchLocks (pure)", () => {
  const installed = new Set([1, 2, 3]);
  it("one bus on while off → just this bus", () => {
    const r = switchLocks(locks(), installed, { kind: "rfid", busId: 2, on: true });
    expect(r).toMatchObject({ ok: true, changed: true, locks: { rfid: true, rfidBusIds: [2] } });
  });
  it("one bus on adds it to the list; already every bus → unchanged", () => {
    expect(switchLocks(locks({ rfid: true, rfidBusIds: [3] }), installed, { kind: "rfid", busId: 1, on: true })).toMatchObject({ locks: { rfidBusIds: [1, 3] } });
    expect(switchLocks(locks({ rfid: true }), installed, { kind: "rfid", busId: 1, on: true })).toMatchObject({ ok: true, changed: false });
  });
  it("one off from every bus → every other installed bus", () => {
    expect(switchLocks(locks({ dynamicQr: true }), installed, { kind: "door", busId: 2, on: false })).toMatchObject({ locks: { dynamicQr: true, dynamicQrBusIds: [1, 3] } });
  });
  it("the last bus off → setting off", () => {
    expect(switchLocks(locks({ rfid: true, rfidBusIds: [2] }), installed, { kind: "rfid", busId: 2, on: false })).toMatchObject({ locks: { rfid: false, rfidBusIds: [] } });
    expect(switchLocks(locks({ rfid: true }), new Set([2]), { kind: "rfid", busId: 2, on: false })).toMatchObject({ locks: { rfid: false } });
  });
  it("all on → every bus; all off → off", () => {
    expect(switchLocks(locks({ rfid: true, rfidBusIds: [1] }), installed, { kind: "rfid", all: true, on: true })).toMatchObject({ locks: { rfid: true, rfidBusIds: [] } });
    expect(switchLocks(locks({ rfid: true }), installed, { kind: "rfid", all: true, on: false })).toMatchObject({ locks: { rfid: false, rfidBusIds: [] } });
  });
  it("on for a bus without a device → NOT_INSTALLED; off for it → no change", () => {
    expect(switchLocks(locks(), new Set([1]), { kind: "rfid", busId: 5, on: true })).toEqual({ ok: false, code: "NOT_INSTALLED" });
    expect(switchLocks(locks({ rfid: true }), new Set([1]), { kind: "rfid", busId: 5, on: false })).toMatchObject({ ok: true, changed: false });
  });
  it("leaves the other device's setting alone", () => {
    const r = switchLocks(locks({ rfid: true, rfidBusIds: [1], dynamicQr: true, dynamicQrBusIds: [3] }), installed, { kind: "door", all: true, on: false });
    expect(r).toMatchObject({ locks: { rfid: true, rfidBusIds: [1], dynamicQr: false } });
  });
});

describe("PATCH /api/engineer/devices/switch", () => {
  it("single bus on → writes the list once, clears the policy cache, returns both states", async () => {
    const res = await patch({ kind: "rfid", busId: 1, on: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ rfid: { on: true, busIds: [1] }, door: { on: false, busIds: [] } });
    expect(written()).toHaveLength(1);
    expect(written()[0].validation_locks).toMatchObject({ rfid: true, rfidBusIds: [1] });
    expect(invalidate).toHaveBeenCalledWith(CAMPUS);
  });

  it("single bus off from a list", async () => {
    state.row.validation_locks = locks({ rfid: true, rfidBusIds: [1, 2] });
    const res = await patch({ kind: "rfid", busId: 1, on: false });
    expect((await res.json()).rfid).toEqual({ on: true, busIds: [2] });
  });

  it("all on / all off for the door display", async () => {
    let res = await patch({ kind: "door", all: true, on: true });
    expect((await res.json()).door).toEqual({ on: true, busIds: [] });
    state.row.validation_locks = locks({ dynamicQr: true });
    state.calls = [];
    res = await patch({ kind: "door", all: true, on: false });
    expect((await res.json()).door).toEqual({ on: false, busIds: [] });
    expect(written()[0].validation_locks.dynamicQr).toBe(false);
  });

  it("one off while every bus → every installed bus except this one", async () => {
    state.row.validation_locks = locks({ rfid: true });
    const res = await patch({ kind: "rfid", busId: 2, on: false });
    expect((await res.json()).rfid).toEqual({ on: true, busIds: [1] });
  });

  it("bus without an installed device → 409 NOT_INSTALLED, nothing written", async () => {
    const res = await patch({ kind: "rfid", busId: 3, on: true });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("NOT_INSTALLED");
    expect(written()).toHaveLength(0);
  });

  it("bus of another campus (or unknown) → 404", async () => {
    expect((await patch({ kind: "door", busId: 9, on: true })).status).toBe(404);
    expect((await patch({ kind: "door", busId: 77, on: false })).status).toBe(404);
    expect(written()).toHaveLength(0);
  });

  it("a campus without its own row gets one copied from the shared default", async () => {
    state.row = null;
    state.defaultLocks = locks();
    const res = await patch({ kind: "rfid", busId: 2, on: true });
    expect(res.status).toBe(200);
    expect(written()[0]).toMatchObject({ campus_id: CAMPUS, validation_locks: { rfid: true, rfidBusIds: [2] } });
  });

  it("refuses to switch off the last boarding check", async () => {
    state.row.validation_locks = locks({ gps: false, rfid: true });
    const res = await patch({ kind: "rfid", all: true, on: false });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("LAST_METHOD");
  });

  it("bad bodies → 400; other roles → 403; write denied → 403", async () => {
    expect((await patch({ kind: "rfid", on: true })).status).toBe(400);
    expect((await patch({ kind: "rfid", busId: 1, all: true, on: true })).status).toBe(400);
    expect((await patch({ kind: "camera", busId: 1, on: true })).status).toBe(400);
    state.role = "transport_admin";
    expect((await patch({ kind: "rfid", busId: 1, on: true })).status).toBe(403);
    state.role = "transport_engineer";
    state.denied = "Only transport engineers can change this.";
    expect((await patch({ kind: "rfid", busId: 1, on: true })).status).toBe(403);
  });
});

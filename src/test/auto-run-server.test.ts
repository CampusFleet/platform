import { beforeEach, describe, expect, it, vi } from "vitest";

/** Minimal fake of supabase-js: each from(table) returns rows from `tables`, rpc calls are recorded. */
const state = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>,
  updates: [] as { table: string; values: any }[],
  rpc: [] as any[],
  rpcError: null as any,
}));
vi.mock("@/lib/supabaseClient", () => {
  const query = (table: string) => {
    const q: any = {
      select: () => q,
      in: () => q,
      eq: () => q,
      order: () => q,
      update: (values: any) => {
        state.updates.push({ table, values });
        return q;
      },
      then: (res: any) => res({ data: state.tables[table] || [], error: null }),
    };
    return q;
  };
  const client = {
    from: (t: string) => query(t),
    rpc: async (_fn: string, args: any) => {
      state.rpc.push(args);
      return state.rpcError ? { data: null, error: state.rpcError } : { data: { ok: true, changed: true }, error: null };
    },
  };
  return { supabaseAdmin: client, db: client };
});

import { autoRunTick } from "@/lib/trips/auto-run-server";

/** 08:00 IST on some day, in ms. */
const at = (hh: number, mm: number) => Date.UTC(2026, 11, 12, hh, mm) - 5.5 * 3600_000;
const shift = { start_time: "07:45:00", end_time: "09:00:00", direction: "HOME_TO_CAMPUS" };

beforeEach(() => {
  state.tables = {};
  state.updates = [];
  state.rpc = [];
  state.rpcError = null;
});

describe("autoRunTick", () => {
  it("starts the bus's run when its recorder is online in the window", async () => {
    state.tables.mdvr_device_config = [{ bus_id: 4, offline_since: null, last_latitude: 29.3, last_longitude: 79.5 }];
    state.tables.trips = [{ id: "t1", bus_id: 4, route_id: "r1", status: "SCHEDULED", started_at: null, shifts: shift, routes: { direction: "HOME_TO_CAMPUS" } }];
    const r = await autoRunTick([{ busId: 4, online: true }], at(7, 20));
    expect(r.started).toBe(1);
    expect(state.rpc[0]).toMatchObject({ p_trip_id: "t1", p_action: "START", p_source: "AUTO_LAGAAM" });
  });
  it("does not start outside the window", async () => {
    state.tables.mdvr_device_config = [{ bus_id: 4, offline_since: null }];
    state.tables.trips = [{ id: "t1", bus_id: 4, status: "SCHEDULED", shifts: shift, routes: null }];
    expect((await autoRunTick([{ busId: 4, online: true }], at(6, 30))).started).toBe(0);
    expect(state.rpc).toHaveLength(0);
  });
  it("ends a run after 15 minutes offline, and marks when the recorder went offline", async () => {
    state.tables.mdvr_device_config = [{ bus_id: 4, offline_since: new Date(at(8, 0)).toISOString(), last_latitude: 29.3, last_longitude: 79.5 }];
    state.tables.trips = [{ id: "t1", bus_id: 4, route_id: null, status: "IN_PROGRESS", started_at: new Date(at(7, 40)).toISOString(), shifts: shift, routes: null }];
    const r = await autoRunTick([{ busId: 4, online: false }], at(8, 16));
    expect(r.ended).toBe(1);
    expect(state.rpc[0]).toMatchObject({ p_action: "END" });
  });
  it("keeps a run going through a short 4G drop", async () => {
    state.tables.mdvr_device_config = [{ bus_id: 4, offline_since: new Date(at(8, 0)).toISOString() }];
    state.tables.trips = [{ id: "t1", bus_id: 4, route_id: null, status: "IN_PROGRESS", started_at: new Date(at(7, 40)).toISOString(), shifts: shift, routes: null }];
    expect((await autoRunTick([{ busId: 4, online: false }], at(8, 5))).ended).toBe(0);
  });
  it("records offline_since the first minute the recorder is offline", async () => {
    state.tables.mdvr_device_config = [{ bus_id: 4, offline_since: null }];
    state.tables.trips = [];
    await autoRunTick([{ busId: 4, online: false }], at(8, 0));
    expect(state.updates.find((u) => u.table === "mdvr_device_config")?.values.offline_since).toBeTruthy();
  });
  it("does nothing before the migration (rpc missing)", async () => {
    state.rpcError = { code: "PGRST202", message: "missing" };
    state.tables.mdvr_device_config = [{ bus_id: 4, offline_since: null }];
    state.tables.trips = [{ id: "t1", bus_id: 4, status: "SCHEDULED", shifts: shift, routes: null }];
    const r = await autoRunTick([{ busId: 4, online: true }], at(7, 50));
    expect(r).toEqual({ started: 0, ended: 0, errors: [] });
  });
});

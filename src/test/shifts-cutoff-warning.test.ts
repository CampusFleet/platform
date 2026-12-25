import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
/** POST / PUT /api/shifts return a non-blocking `warning` when the chart cutoff is below the depot advice. */
const state = vi.hoisted(() => ({
  tables: {} as Record<string, any>,
  writes: [] as { table: string; op: string; value: any }[],
}));
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: async () => ({ userId: "ta-1", role: "transport_admin" }) }));
vi.mock("@/lib/redis", () => ({ cacheGet: async () => null, cacheSet: async () => true, cacheDel: async () => true }));
vi.mock("@/lib/security/campus-scope", () => ({ getCampusScope: async () => ({ all: false, campusIds: ["c1"] }), scopeAllows: () => true }));
vi.mock("@/lib/audit/log", () => ({ actorFromSession: () => ({ userId: "ta-1", role: "transport_admin" }) }));
vi.mock("@/lib/transport-admin-data", () => ({ pendingChangeOf: () => null }));
vi.mock("@/lib/shifts/changes", () => ({
  applyShiftChangeEffects: async () => ({ overlappingBuses: [] }),
  cancelPendingShiftChange: async () => null,
  checkShiftChange: async () => null,
  deleteOrRetireShift: async () => ({ deleted: true }),
  scheduleShiftChange: async () => ({ from: "2027-02-03" }),
  splitTimeChange: () => ({ time: {}, rest: {} }),
}));
vi.mock("@/lib/supabaseClient", () => {
  const chain = (table: string) => {
    let rows: any = state.tables[table];
    const c: any = {
      select: () => c,
      eq: () => c,
      in: () => c,
      order: () => c,
      insert: (v: any) => {
        state.writes.push({ table, op: "insert", value: v });
        rows = { ...v };
        return c;
      },
      update: (v: any) => {
        state.writes.push({ table, op: "update", value: v });
        rows = { ...(state.tables[table] || {}), ...v };
        return c;
      },
      maybeSingle: async () => ({ data: Array.isArray(rows) ? rows[0] ?? null : rows ?? null, error: null }),
      single: async () => ({ data: Array.isArray(rows) ? rows[0] ?? null : rows ?? null, error: null }),
      then: (res: any) => res({ data: rows ?? [], error: null }),
    };
    return c;
  };
  const client = { from: chain, rpc: async () => ({ data: null, error: null }) };
  return { db: client, supabaseAdmin: client };
});
import { POST, PUT } from "@/app/api/shifts/route";
const req = (method: string, body: unknown) => new NextRequest("http://localhost/api/shifts", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
describe("shifts API cutoff warning", () => {
  beforeEach(() => {
    state.writes = [];
    state.tables = {
      routes: [{ id: "r1", campus_id: "c1", rest_zone_id: "z1", is_active: true, route_kind: "COMMUTER" }, { id: "r2", campus_id: "c1", rest_zone_id: "z2", is_active: true, route_kind: "COMMUTER" }],
      depot_drive_times: [{ campus_id: "c1", rest_zone_id: "z1", duration_min: 40 }, { campus_id: "c1", rest_zone_id: "z2", duration_min: 25 }],
      rest_zones: [{ id: "z1", name: "Haldwani" }, { id: "z2", name: "Kathgodam" }],
      shifts: { id: "sh-1", name: "Evening Drop", campus_id: "c1", start_time: "16:15:00", end_time: "17:30:00", booking_cutoff_minutes: 60, direction: "CAMPUS_TO_HOME", is_active: true, is_special: false },
    };
  });
  it("POST saves and warns when the cutoff is below max drive + 10", async () => {
    const r = await POST(req("POST", { name: "Evening Drop", direction: "CAMPUS_TO_HOME", shiftType: "EVENING", startTime: "16:15", endTime: "17:30", bookingCutoffMins: 30 }));
    const d = await r.json();
    expect(r.status).toBe(200);
    expect(d.success).toBe(true);
    expect(state.writes.some((w) => w.table === "shifts" && w.op === "insert" && w.value.booking_cutoff_minutes === 30)).toBe(true);
    expect(d.warning).toBe("Lower than recommended: a standby bus at the depot may not reach campus in time. Recommended: at least 50 min.");
  });
  it("POST has no warning at or above the recommendation, nor for incoming shifts", async () => {
    const ok = await (await POST(req("POST", { name: "Evening", direction: "CAMPUS_TO_HOME", startTime: "16:15", endTime: "17:30", bookingCutoffMins: 50 }))).json();
    expect(ok.warning).toBeUndefined();
    const morning = await (await POST(req("POST", { name: "Morning", direction: "HOME_TO_CAMPUS", startTime: "07:15", endTime: "08:30", bookingCutoffMins: 20 }))).json();
    expect(morning.warning).toBeUndefined();
  });
  it("PUT saves a low cutoff and returns the warning; unknown drive counts as 60", async () => {
    state.tables.depot_drive_times = [{ campus_id: "c1", rest_zone_id: "z2", duration_min: 25 }]; // z1 unknown → 60 + 10 = 70
    const r = await PUT(req("PUT", { id: "sh-1", bookingCutoffMins: 60 }));
    const d = await r.json();
    expect(d.success).toBe(true);
    expect(state.writes.some((w) => w.table === "shifts" && w.op === "update" && w.value.booking_cutoff_minutes === 60)).toBe(true);
    expect(d.warning).toContain("at least 70 min");
  });
  it("PUT without a cutoff change has no warning", async () => {
    const d = await (await PUT(req("PUT", { id: "sh-1", name: "Evening Drop 2" }))).json();
    expect(d.success).toBe(true);
    expect(d.warning).toBeUndefined();
  });
});

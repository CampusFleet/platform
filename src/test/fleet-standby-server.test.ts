import { beforeEach, describe, expect, it, vi } from "vitest";
/** decideDueStandbys (src/lib/fleet/standby-server.ts) against an in-memory table mock. */
const st = vi.hoisted(() => ({
  t: {} as Record<string, any[]>,
  rpcs: [] as { fn: string; args: any }[],
  notes: [] as { users: string[]; type: string; message: string }[],
  rpcResult: {} as Record<string, any>,
}));
vi.mock("@/lib/notifications/notify", () => ({ notifyUsers: async (users: string[], n: any) => (st.notes.push({ users, type: n.type, message: n.message }), { inserted: users.length }) }));
vi.mock("@/lib/audit/log", () => ({ writeAudit: async () => undefined, SYSTEM_ACTOR: { userId: null, role: "system" } }));
vi.mock("@/lib/security/campus-scope", () => ({ getCampusScope: async () => ({ all: true }), scopeAllows: () => true }));
vi.mock("@/lib/trips/live-snapshot", () => ({ invalidateTripLive: async () => undefined }));
vi.mock("@/lib/manager/route-change-notify", () => ({ notifyRunBusChange: async () => ({ told: 0, userIds: [] }) }));
vi.mock("@/lib/fleet/places", () => ({ loadDriveTimes: async () => new Map([["c1|z1", 40]]) }));
vi.mock("@/lib/supabaseClient", () => {
  const from = (table: string) => {
    const filters: ((r: any) => boolean)[] = [];
    let patch: any = null;
    let limitN = Infinity;
    const rows = () => (st.t[table] || []).filter((r) => filters.every((f) => f(r)));
    const run = () => {
      const hit = rows().slice(0, limitN);
      if (patch) for (const r of hit) Object.assign(r, patch);
      return hit;
    };
    const c: any = {
      select: () => c,
      order: () => c,
      limit: (n: number) => ((limitN = n), c),
      eq: (k: string, v: any) => (filters.push((r) => r[k] === v), c),
      neq: (k: string, v: any) => (filters.push((r) => r[k] !== v), c),
      in: (k: string, v: any[]) => (filters.push((r) => v.includes(r[k])), c),
      is: (k: string, v: any) => (filters.push((r) => (r[k] ?? null) === v), c),
      not: (k: string, _op: string, v: any) => (filters.push((r) => (r[k] ?? null) !== v), c),
      lte: (k: string, v: any) => (filters.push((r) => r[k] <= v), c),
      update: (p: any) => ((patch = p), c),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (res: any) => res({ data: run(), error: null }),
    };
    return c;
  };
  const rpc = async (fn: string, args: any) => {
    st.rpcs.push({ fn, args });
    if (fn === "finish_fleet_standby") {
      const row = st.t.fleet_standby.find((r) => r.id === args.p_id && r.status === "STANDBY");
      if (!row) return { data: { ok: false }, error: null };
      Object.assign(row, { status: args.p_status, reason: args.p_reason });
      return { data: { ok: true }, error: null };
    }
    return { data: st.rpcResult[fn] ?? { ok: true }, error: null };
  };
  const client = { from, rpc };
  return { db: client, supabaseAdmin: client };
});
import { decideDueStandbys } from "@/lib/fleet/standby-server";
const NOW = Date.parse("2027-02-02T15:46:00+05:30");
function seed(opts: { students: number; needsConfirmation: number; leaveEarly: number; teachers: number; idleCapacity: number | null }) {
  const res: any[] = [];
  for (let i = 0; i < opts.students; i++) res.push({ trip_id: "t-pm", status: "ASSIGNED", needs_confirmation: i < opts.needsConfirmation });
  for (let i = 0; i < opts.leaveEarly; i++) res.push({ trip_id: "t-pm", status: "ASSIGNED", assigned_by: "MANUAL" });
  res.push({ trip_id: "t-pm", status: "CANCELLED" }); // not counted
  st.t = {
    fleet_standby: [{ id: "s1", bus_id: 12, campus_id: "c1", plan_date: "2027-02-02", trip_id: "t-pm", depot_place: "depot:z1", decide_at: "2027-02-02T10:15:00.000Z", status: "STANDBY", decided_at: null, reason: {} }],
    trips: [
      { id: "t-pm", status: "SCHEDULED", bus_id: 12, route_id: "r1", shift_id: "pm", trip_date: "2027-02-02", route: { name: "Haldwani", campus_id: "c1" }, shift: { name: "Evening Drop", start_time: "16:15:00" }, bus: { bus_number: 12, capacity: 40 }, driver_id: "d12", conductor_id: null },
    ],
    bus_reservations: res,
    teacher_reservations: Array.from({ length: opts.teachers }, () => ({ trip_id: "t-pm", status: "ASSIGNED" })),
    campuses: [{ id: "c1", name: "Bhimtal campus" }],
    rest_zones: [{ id: "z1", name: "Haldwani" }],
    buses: opts.idleCapacity == null ? [] : [{ id: 9, bus_number: 9, capacity: opts.idleCapacity, status: "ACTIVE", campus_id: "c1" }],
    bus_zone_events: [{ bus_id: 9, area_kind: "CAMPUS_PARKING", campus_id: "c1", left_at: null }],
    bus_crew_assignments: [{ bus_id: 9, driver_id: "d9", conductor_id: "k9" }],
    bus_day_plans: [
      { plan_date: "2027-02-02", bus_id: 12, seq: 2, kind: "PARK", from_place: "depot:z1", to_place: "depot:z1", start_min: 480, end_min: 945 },
      { plan_date: "2027-02-02", bus_id: 12, seq: 3, kind: "EMPTY", from_place: "depot:z1", to_place: "campus:c1", start_min: 945, end_min: 985 },
      { plan_date: "2027-02-02", bus_id: 12, seq: 4, kind: "RUN", from_place: "campus:c1", to_place: "depot:z1", start_min: 975, end_min: 1035, trip_id: "t-pm" },
    ],
    staff: [{ id: "d12", user_id: "u-d12" }],
    users: [{ id: "m1", role: "transport_manager", campus_id: "c1" }],
  };
}
describe("decideDueStandbys", () => {
  beforeEach(() => {
    st.rpcs = [];
    st.notes = [];
    st.rpcResult = {};
  });
  it("counts needs_confirmation, leave-early and teacher seats; fits → RELEASED via manager_update_run", async () => {
    seed({ students: 24, needsConfirmation: 5, leaveEarly: 2, teachers: 2, idleCapacity: 30 }); // 28 riders ≤ 30 − 2
    const r = await decideDueStandbys(NOW);
    expect(r).toEqual({ called: 0, released: 1, cancelled: 0 });
    const upd = st.rpcs.find((x) => x.fn === "manager_update_run")!;
    expect(upd.args).toMatchObject({ p_trip_id: "t-pm", p_bus_id: 9, p_driver_id: "d9", p_conductor_id: "k9" });
    const fin = st.rpcs.find((x) => x.fn === "finish_fleet_standby")!;
    expect(fin.args).toMatchObject({ p_status: "RELEASED", p_from_seq: 3, p_steps: [] });
    expect(fin.args.p_reason.decision).toMatchObject({ riders: 28, capacityWithoutB: 28 });
    expect(st.notes.find((n) => n.type === "FLEET_STANDBY")?.message).toBe("Bus 12 stays at Haldwani depot: Bus 9 takes the 16:15 Evening Drop (28 riders, 28 seats free on other buses).");
  });
  it("one rider short (needs_confirmation still counted) → CALLED, crew told to come now", async () => {
    seed({ students: 25, needsConfirmation: 5, leaveEarly: 2, teachers: 2, idleCapacity: 30 }); // 29 > 28
    const r = await decideDueStandbys(NOW);
    expect(r.called).toBe(1);
    expect(st.rpcs.some((x) => x.fn === "manager_update_run")).toBe(false);
    const fin = st.rpcs.find((x) => x.fn === "finish_fleet_standby")!;
    expect(fin.args.p_status).toBe("CALLED");
    expect(fin.args.p_steps[0]).toMatchObject({ kind: "EMPTY", from: "depot:z1", to: "campus:c1", start: 946, end: 986 });
    expect(st.notes.find((n) => n.type === "BUS_CHANGE_CREW")?.message).toBe("Bus 12: come to Bhimtal campus now for the 16:15 Evening Drop");
    expect(st.notes.some((n) => n.type === "FLEET_STANDBY")).toBe(true);
  });
  it("missing data (no capacity) → CALLED", async () => {
    seed({ students: 3, needsConfirmation: 0, leaveEarly: 0, teachers: 0, idleCapacity: null });
    expect((await decideDueStandbys(NOW)).called).toBe(1);
  });
  it("the reassign RPC refusing → CALLED", async () => {
    seed({ students: 3, needsConfirmation: 0, leaveEarly: 0, teachers: 0, idleCapacity: 30 });
    st.rpcResult.manager_update_run = { ok: false, error: "That bus is already on Morning at that time." };
    const r = await decideDueStandbys(NOW);
    expect(r.called).toBe(1);
    expect(st.t.fleet_standby[0].status).toBe("CALLED");
  });
  it("the run changed bus → CANCELLED", async () => {
    seed({ students: 3, needsConfirmation: 0, leaveEarly: 0, teachers: 0, idleCapacity: 30 });
    st.t.trips[0].bus_id = 44;
    expect((await decideDueStandbys(NOW)).cancelled).toBe(1);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>,
  updates: [] as { table: string; values: any; id?: string }[],
}));

vi.mock("@/lib/supabaseClient", () => {
  const mk = (table: string) => {
    const filters: Record<string, any> = {};
    const self: any = {
      select: () => self,
      eq: (k: string, v: any) => {
        filters[k] = v;
        return self;
      },
      gte: () => self,
      in: () => self,
      is: () => self,
      not: () => self,
      limit: () => self,
      maybeSingle: async () => {
        const rows = (st.tables[table] || []).filter((r) =>
          Object.entries(filters).every(([k, v]) => r[k] === v)
        );
        return { data: rows[0] ?? null, error: null };
      },
      update: (values: any) => {
        const up: any = {
          eq: (k: string, v: any) => {
            if (k === "id") st.updates.push({ table, values, id: v });
            return up;
          },
          in: () => up,
          is: async () => ({ error: null }),
          then: (r: any) => r({ error: null }),
        };
        return up;
      },
      then: (r: any) => {
        const rows = (st.tables[table] || []).filter((row) =>
          Object.entries(filters).every(([k, v]) => row[k] === v)
        );
        return r({ data: rows, error: null });
      },
    };
    return self;
  };
  const client = { from: mk };
  return { db: client, supabaseAdmin: client };
});
vi.mock("@/lib/audit/log", () => ({ writeAudit: async () => {} }));
vi.mock("@/lib/redis", () => ({ cacheDel: async () => {}, invalidateCachedStudentProfile: async () => {} }));

import { rehomeReservationsOnRouteChange } from "@/lib/students/home";

beforeEach(() => {
  st.updates = [];
  st.tables = {
    bus_reservations: [
      {
        id: "res-1",
        student_id: "s1",
        trip_id: "trip-old",
        bus_id: 50,
        shift_id: "shift-2",
        reservation_date: "2026-12-22",
        boarding_stop_id: "stop-campus",
        chosen_seat: "4C",
        auto_assigned_seat: "4C",
        status: "ASSIGNED",
        boarded_at: null,
      },
      {
        id: "res-taken",
        student_id: "s2",
        trip_id: "trip-new",
        bus_id: 53,
        shift_id: "shift-2",
        reservation_date: "2026-12-22",
        boarding_stop_id: "stop-campus",
        chosen_seat: "4C",
        auto_assigned_seat: "4C",
        status: "ASSIGNED",
        boarded_at: null,
      },
    ],
    trips: [
      { id: "trip-old", route_id: "rt-old", shift_id: "shift-2", trip_date: "2026-12-22", bus_id: 50, status: "SCHEDULED", manifest_locked: false, trip_kind: "REGULAR" },
      { id: "trip-new", route_id: "rt-new", shift_id: "shift-2", trip_date: "2026-12-22", bus_id: 53, status: "SCHEDULED", manifest_locked: false, trip_kind: "REGULAR" },
    ],
    shifts: [{ id: "shift-2", direction: "CAMPUS_TO_HOME" }],
    buses: [{ id: 53, capacity: 4, seat_layout: "2x2", total_rows: 1, teacher_seats_count: 0, seat_map: { v: 1, layout: "2x2", rows: 2, backBench: false, removed: ["1C", "1D"] } }],
    teacher_reservations: [],
  };
});

describe("rehomeReservationsOnRouteChange", () => {
  it("moves unlocked booking to new route trip/bus and picks a free seat when old seat is taken", async () => {
    const out = await rehomeReservationsOnRouteChange("s1", "rt-new", "stop-bhakda");
    expect(out).toEqual({ moved: 1, updatedStop: 0 });
    expect(st.updates).toHaveLength(1);
    expect(st.updates[0]).toMatchObject({
      table: "bus_reservations",
      id: "res-1",
      values: {
        trip_id: "trip-new",
        bus_id: 53,
        boarding_stop_id: "stop-campus",
        chosen_seat: "1A",
        auto_assigned_seat: "1A",
      },
    });
  });

  it("updates boarding_stop_id on HOME_TO_CAMPUS rides when moving trips", async () => {
    st.tables.shifts = [{ id: "shift-2", direction: "HOME_TO_CAMPUS" }];
    const out = await rehomeReservationsOnRouteChange("s1", "rt-new", "stop-bhakda");
    expect(out.moved).toBe(1);
    expect(st.updates[0].values.boarding_stop_id).toBe("stop-bhakda");
  });

  it("skips manifest-locked and inter-campus trips", async () => {
    st.tables.trips[0].manifest_locked = true;
    expect(await rehomeReservationsOnRouteChange("s1", "rt-new", "stop-bhakda")).toEqual({ moved: 0, updatedStop: 0 });
    st.tables.trips[0].manifest_locked = false;
    st.tables.trips[0].trip_kind = "INTER_CAMPUS";
    expect(await rehomeReservationsOnRouteChange("s1", "rt-new", "stop-bhakda")).toEqual({ moved: 0, updatedStop: 0 });
    expect(st.updates).toHaveLength(0);
  });
});

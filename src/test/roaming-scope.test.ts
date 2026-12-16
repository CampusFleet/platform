import { describe, it, expect, vi, beforeEach } from "vitest";
import { pickRoamingBooking } from "@/lib/boarding/roaming";

/** /api/boarding/roaming: GET has the same scope as POST; check-in by student uses today's booking on this trip. */
const session = { current: null as any };
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn(async () => session.current) }));
const crewsBusToday = vi.fn(async (_u: string, _b: number) => false);
vi.mock("@/lib/gate/ingest", () => ({ crewsBusToday: (u: string, b: number) => crewsBusToday(u, b) }));
vi.mock("@/lib/redis", () => ({ cacheGet: vi.fn(async () => null), cacheSet: vi.fn(), cacheDel: vi.fn() }));
vi.mock("@/lib/time-manager", () => ({ getTodayIST: () => "2026-12-10" }));
vi.mock("@/lib/boarding/roll-call", () => ({
  getActiveRollCall: vi.fn(async () => null),
  startRollCall: vi.fn(),
  remindRollCall: vi.fn(),
  isRollCallError: () => false,
}));

const tables: Record<string, any[]> = {};
const queries: { table: string; filters: [string, unknown][] }[] = [];
function builder(table: string) {
  const filters: [string, unknown][] = [];
  queries.push({ table, filters });
  const rows = () => (tables[table] || []).filter((r) => filters.every(([c, v]) => (Array.isArray(v) ? v.includes(r[c]) : r[c] === v)));
  const b: any = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push([c, v]), b),
    in: (c: string, v: unknown[]) => (filters.push([c, v]), b),
    neq: () => b,
    order: () => b,
    limit: () => b,
    update: () => b,
    insert: async () => ({ data: null, error: null }),
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    single: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: any) => resolve({ data: rows(), error: null }),
  };
  return b;
}
vi.mock("@/lib/supabaseClient", () => ({
  supabaseAdmin: { from: (t: string) => builder(t) },
  db: { from: (t: string) => builder(t) },
}));

const get = (qs: string) => new Request(`http://x/api/boarding/roaming?${qs}`) as any;
const post = (body: unknown) =>
  new Request("http://x/api/boarding/roaming", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) as any;

beforeEach(() => {
  vi.clearAllMocks();
  queries.length = 0;
  crewsBusToday.mockResolvedValue(false);
  tables.trips = [{ id: "trip-7", bus_id: 7, shift_id: "sh-am", trip_code: "T7", status: "SCHEDULED", bus: { bus_number: 7, capacity: 40 } }];
  tables.students = [{ id: "stu-own", user_id: "user-own" }];
  tables.users = [{ id: "user-own", role: "student" }];
  tables.bus_reservations = [];
  tables.bus_departure_alerts = [];
});

describe("pickRoamingBooking (date rule)", () => {
  const trip = { id: "trip-7", bus_id: 7, shift_id: "sh-am" };
  const row = (o: Partial<any>) => ({ id: "b", trip_id: null, bus_id: 7, shift_id: "sh-am", reservation_date: "2026-12-10", status: "CONFIRMED", ...o });
  it("picks today's booking on this trip", () => {
    expect(pickRoamingBooking([row({ id: "b1", trip_id: "trip-7" })], trip, "2026-12-10")?.id).toBe("b1");
  });
  it("accepts a booking with no trip yet on the same bus and shift", () => {
    expect(pickRoamingBooking([row({ id: "b2" })], trip, "2026-12-10")?.id).toBe("b2");
  });
  it("never picks another day's booking", () => {
    expect(pickRoamingBooking([row({ id: "old", trip_id: "trip-7", reservation_date: "2026-12-09" })], trip, "2026-12-10")).toBeNull();
    expect(pickRoamingBooking([row({ id: "next", reservation_date: "2026-12-11" })], trip, "2026-12-10")).toBeNull();
  });
  it("ignores other trips, other buses and other shifts", () => {
    expect(pickRoamingBooking([row({ trip_id: "trip-9" }), row({ bus_id: 8 }), row({ shift_id: "sh-pm" })], trip, "2026-12-10")).toBeNull();
  });
  it("prefers the trip_id match", () => {
    expect(pickRoamingBooking([row({ id: "loose" }), row({ id: "exact", trip_id: "trip-7" })], trip, "2026-12-10")?.id).toBe("exact");
  });
});

describe("GET scope", () => {
  it("rejects a conductor who does not crew the trip's bus today", async () => {
    session.current = { userId: "user-c2", role: "conductor" };
    const { GET } = await import("@/app/api/boarding/roaming/route");
    const res = await GET(get("tripId=trip-7"));
    expect(res.status).toBe(403);
    expect(crewsBusToday).toHaveBeenCalledWith("user-c2", 7);
  });
  it("lets the bus's own conductor read it, with the trip code (internal)", async () => {
    session.current = { userId: "user-c1", role: "conductor" };
    crewsBusToday.mockResolvedValue(true);
    const { GET } = await import("@/app/api/boarding/roaming/route");
    const res = await GET(get("tripId=trip-7"));
    expect(res.status).toBe(200);
    expect((await res.json()).trip.tripCode).toBe("T7");
  });
  it("lets managers read any bus without the crew check", async () => {
    session.current = { userId: "user-m", role: "transport_manager" };
    const { GET } = await import("@/app/api/boarding/roaming/route");
    const res = await GET(get("tripId=trip-7"));
    expect(res.status).toBe(200);
    expect(crewsBusToday).not.toHaveBeenCalled();
  });
  it("a student only gets their own booking of today, never the queried trip or student", async () => {
    session.current = { userId: "user-own", role: "student" };
    tables.bus_reservations = [{ id: "b-own", student_id: "stu-own", trip_id: "trip-7", reservation_date: "2026-12-10", status: "CONFIRMED", chosen_seat: "3A" }];
    const { GET } = await import("@/app/api/boarding/roaming/route");
    const res = await GET(get("tripId=trip-9&studentId=stu-other"));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(json.studentBooking?.id).toBe("b-own");
    expect(json.trip.tripCode).toBeUndefined();
    const lookup = queries.find((q) => q.table === "bus_reservations" && q.filters.some(([c]) => c === "student_id"));
    expect(lookup?.filters).toEqual(expect.arrayContaining([["student_id", "stu-own"], ["reservation_date", "2026-12-10"]]));
  });
  it("a student with no booking today gets nothing and caches the empty lookup", async () => {
    session.current = { userId: "user-own", role: "student" };
    tables.bus_reservations = [{ id: "b-old", student_id: "stu-own", trip_id: "trip-7", reservation_date: "2026-12-09", status: "CONFIRMED" }];
    const { cacheSet } = await import("@/lib/redis");
    const { GET } = await import("@/app/api/boarding/roaming/route");
    const res = await GET(get(""));
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect((await res.json()).studentBooking).toBeNull();
    expect(cacheSet).toHaveBeenCalledWith("roaming:student-id:user-own", { studentId: "stu-own" }, 300);
    expect(cacheSet).toHaveBeenCalledWith("roaming:student-trip:stu-own:2026-12-10", { tripId: null }, 20);
  });
});

describe("POST CHECK_IN_ROAMING by studentId", () => {
  it("needs the trip", async () => {
    session.current = { userId: "user-m", role: "transport_manager" };
    const { POST } = await import("@/app/api/boarding/roaming/route");
    expect((await POST(post({ action: "CHECK_IN_ROAMING", studentId: "stu-own" }))).status).toBe(400);
  });
  it("refuses a booking of another day with a clear message", async () => {
    session.current = { userId: "user-m", role: "transport_manager" };
    tables.bus_reservations = [{ id: "b-old", student_id: "stu-own", trip_id: "trip-7", bus_id: 7, shift_id: "sh-am", reservation_date: "2026-12-09", status: "CONFIRMED" }];
    const { POST } = await import("@/app/api/boarding/roaming/route");
    const res = await POST(post({ action: "CHECK_IN_ROAMING", studentId: "stu-own", tripId: "trip-7" }));
    expect(res.status).toBe(404);
    expect((await res.json()).message).toMatch(/no confirmed booking today/i);
  });
});

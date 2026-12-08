import { describe, it, expect, vi, beforeEach } from "vitest";

/** Roll call API auth: identity from the session only; crew limited to the bus they crew today. */

const session = { current: null as any };
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn(async () => session.current) }));

const crewsBusToday = vi.fn(async (_userId: string, _busId: number) => false);
vi.mock("@/lib/gate/ingest", () => ({ crewsBusToday: (u: string, b: number) => crewsBusToday(u, b) }));

const trips: Record<string, { id: string; bus_id: number }> = { "trip-7": { id: "trip-7", bus_id: 7 } };
const rpc = vi.fn();
const tables: Record<string, any[]> = {};
function builder(table: string) {
  const filters: [string, unknown][] = [];
  const b: any = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push([c, v]), b),
    in: () => b,
    order: () => b,
    limit: () => b,
    maybeSingle: async () => {
      if (table === "trips") return { data: trips[String(filters.find(([c]) => c === "id")?.[1])] ?? null, error: null };
      if (table === "students") return { data: { id: "stu-own" }, error: null };
      const rows = (tables[table] || []).filter((r) => filters.every(([c, v]) => r[c] === v));
      return { data: rows[0] ?? null, error: null };
    },
  };
  return b;
}
vi.mock("@/lib/supabaseClient", () => ({
  supabaseAdmin: { from: (t: string) => builder(t), rpc: (...a: unknown[]) => rpc(...a) },
  db: { from: (t: string) => builder(t), rpc: (...a: unknown[]) => rpc(...a) },
}));
vi.mock("@/lib/redis", () => ({ cacheGet: vi.fn(async () => null), cacheSet: vi.fn(), cacheDel: vi.fn() }));
vi.mock("@/lib/push/send", () => ({ sendPush: vi.fn(async () => ({ sent: 0, failed: 0, pruned: 0, configured: false })) }));

const post = (url: string, body: unknown) =>
  new Request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) as any;

beforeEach(() => {
  vi.clearAllMocks();
  crewsBusToday.mockResolvedValue(false);
  tables.roll_calls = [{ id: "rc_1", trip_id: "trip-7", bus_id: 7, status: "ACTIVE" }];
});

describe("POST /api/students/roll-call/answer", () => {
  it("rejects a studentId in the body (strict schema): a student can't answer for someone else", async () => {
    session.current = { userId: "user-own", role: "student", email: "s@x" };
    const { POST } = await import("@/app/api/students/roll-call/answer/route");
    const res = await POST(post("http://x/api/students/roll-call/answer", { rollCallId: "rc_1", answer: "IN_BUS", studentId: "stu-other" }));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("answers with the session's own student id", async () => {
    session.current = { userId: "user-own", role: "student", email: "s@x" };
    rpc.mockResolvedValue({ data: { ok: true, reservationStatus: "BOARDED" }, error: null });
    const { POST } = await import("@/app/api/students/roll-call/answer/route");
    const res = await POST(post("http://x/api/students/roll-call/answer", { rollCallId: "rc_1", answer: "COMING" }));
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("roll_call_answer", expect.objectContaining({ p_student_id: "stu-own", p_roll_call_id: "rc_1", p_answer: "COMING" }));
    const json = await res.json();
    expect(json.etaAt).toBeTruthy();
  });

  it("returns 403 when the student is not on that roll call's list", async () => {
    session.current = { userId: "user-own", role: "student", email: "s@x" };
    rpc.mockResolvedValue({ data: { ok: false, code: "NOT_ON_LIST" }, error: null });
    const { POST } = await import("@/app/api/students/roll-call/answer/route");
    const res = await POST(post("http://x/api/students/roll-call/answer", { rollCallId: "rc_1", answer: "IN_BUS" }));
    expect(res.status).toBe(403);
  });

  it("needs confirmNotComing for “Not coming today”", async () => {
    session.current = { userId: "user-own", role: "student", email: "s@x" };
    const { POST } = await import("@/app/api/students/roll-call/answer/route");
    const res = await POST(post("http://x/api/students/roll-call/answer", { rollCallId: "rc_1", answer: "NOT_COMING" }));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated calls", async () => {
    session.current = null;
    const { POST } = await import("@/app/api/students/roll-call/answer/route");
    const res = await POST(post("http://x/api/students/roll-call/answer", { rollCallId: "rc_1", answer: "IN_BUS" }));
    expect(res.status).toBe(401);
  });
});

describe("/api/conductor/roll-call access", () => {
  it("rejects a conductor who does not crew that bus today", async () => {
    session.current = { userId: "user-c2", role: "conductor", fullName: "Other Conductor" };
    const { GET, POST } = await import("@/app/api/conductor/roll-call/route");
    const g = await GET({ nextUrl: new URL("http://x/api/conductor/roll-call?tripId=trip-7") } as any);
    expect(g.status).toBe(403);
    const p = await POST(post("http://x/api/conductor/roll-call", { tripId: "trip-7", action: "start" }));
    expect(p.status).toBe(403);
    expect(crewsBusToday).toHaveBeenCalledWith("user-c2", 7);
  });

  it("rejects students", async () => {
    session.current = { userId: "user-own", role: "student" };
    const { POST } = await import("@/app/api/conductor/roll-call/route");
    const p = await POST(post("http://x/api/conductor/roll-call", { tripId: "trip-7", action: "close" }));
    expect(p.status).toBe(403);
  });

  it("returns 404 for an unknown trip and 400 for an unsafe id", async () => {
    session.current = { userId: "user-m", role: "transport_manager" };
    const { POST } = await import("@/app/api/conductor/roll-call/route");
    expect((await POST(post("http://x/api/conductor/roll-call", { tripId: "nope", action: "start" }))).status).toBe(404);
    expect((await POST(post("http://x/api/conductor/roll-call", { tripId: "a,b", action: "start" }))).status).toBe(400);
  });
});

describe("/api/boarding/roaming same-bus rule", () => {
  it("rejects TRIGGER_DEPARTURE_ALERT from a conductor of another bus", async () => {
    session.current = { userId: "user-c2", role: "conductor", fullName: "Other Conductor" };
    const { POST } = await import("@/app/api/boarding/roaming/route");
    const res = await POST(post("http://x/api/boarding/roaming", { action: "TRIGGER_DEPARTURE_ALERT", tripId: "trip-7" }));
    expect(res.status).toBe(403);
    expect(crewsBusToday).toHaveBeenCalledWith("user-c2", 7);
  });

  it("rejects crew-only actions from students", async () => {
    session.current = { userId: "user-own", role: "student" };
    const { POST } = await import("@/app/api/boarding/roaming/route");
    const res = await POST(post("http://x/api/boarding/roaming", { action: "DISMISS_ALERT", tripId: "trip-7" }));
    expect(res.status).toBe(403);
  });
});

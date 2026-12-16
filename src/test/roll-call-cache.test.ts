import { describe, it, expect, vi, beforeEach } from "vitest";

const mem = new Map<string, any>();
const cacheGet = vi.fn(async (k: string) => mem.get(k) ?? null);
const cacheSet = vi.fn(async (k: string, v: any, _ttl?: number) => {
  mem.set(k, v);
  return true;
});
const cacheDel = vi.fn(async (k: string) => {
  mem.delete(k);
  return true;
});

vi.mock("@/lib/redis", () => ({
  cacheGet: (k: string) => cacheGet(k),
  cacheSet: (k: string, v: any, ttl?: number) => cacheSet(k, v, ttl),
  cacheDel: (k: string) => cacheDel(k),
}));

const counts: Record<string, number> = { roll_calls: 0, roll_call_answers: 0, trips: 0 };
let activeRows: any[] = [];
let answerRows: any[] = [];
let tripRow: any = null;
const rpc = vi.fn(async () => ({ data: { ok: true, reservationStatus: "BOARDED" }, error: null }));

function builder(table: string) {
  const filters: [string, unknown][] = [];
  const b: any = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push([c, v]), b),
    in: () => b,
    order: () => b,
    limit: () => b,
    maybeSingle: async () => {
      counts[table] = (counts[table] || 0) + 1;
      if (table === "roll_calls") return { data: activeRows[0] ?? null, error: null };
      if (table === "trips") return { data: tripRow, error: null };
      return { data: null, error: null };
    },
    then: (resolve: any) => {
      counts[table] = (counts[table] || 0) + 1;
      if (table === "roll_calls") return resolve({ data: activeRows, error: null });
      if (table === "roll_call_answers") {
        const sid = filters.find(([c]) => c === "student_id")?.[1];
        return resolve({ data: answerRows.filter((r) => r.student_id === sid), error: null });
      }
      return resolve({ data: [], error: null });
    },
  };
  return b;
}

vi.mock("@/lib/supabaseClient", () => ({
  supabaseAdmin: { from: (t: string) => builder(t), rpc: (...a: unknown[]) => (rpc as any)(...a) },
  db: { from: (t: string) => builder(t), rpc: (...a: unknown[]) => (rpc as any)(...a) },
}));
vi.mock("@/lib/push/ring", () => ({ ringUsers: vi.fn(async () => ({ inserted: 0 })) }));

describe("getStudentActiveRollCall caching", () => {
  beforeEach(() => {
    mem.clear();
    counts.roll_calls = 0;
    counts.roll_call_answers = 0;
    counts.trips = 0;
    activeRows = [];
    answerRows = [];
    tripRow = {
      id: "trip-4",
      bus_id: 53,
      shift_id: "shift-1",
      trip_date: "2026-12-16",
      status: "SCHEDULED",
      bus: { bus_number: 4 },
      shift: { name: "Morning", start_time: "07:15:00" },
      route: { name: "Bhakda" },
    };
    vi.clearAllMocks();
  });

  it("caches empty active list globally so students hit 0 per-student DB queries", async () => {
    const { getStudentActiveRollCall } = await import("@/lib/boarding/roll-call");
    expect(await getStudentActiveRollCall("s-1")).toBeNull();
    expect(await getStudentActiveRollCall("s-2")).toBeNull();
    expect(counts.roll_calls).toBe(1);
    expect(counts.roll_call_answers).toBe(0);
    expect(counts.trips).toBe(0);
  });

  it("invalidates immediately on round bump (reminder) and close", async () => {
    const future = new Date(Date.now() + 600_000).toISOString();
    activeRows = [{ id: "rc-1", trip_id: "trip-4", round: 1, closes_at: future, started_at: new Date().toISOString() }];
    answerRows = [{ roll_call_id: "rc-1", student_id: "s-1", answer: "NO_REPLY", answered_at: null, eta_at: null, location_ok: null }];
    const { getStudentActiveRollCall, invalidateActiveRollCalls } = await import("@/lib/boarding/roll-call");

    const v1 = await getStudentActiveRollCall("s-1");
    expect(v1?.rollCall.round).toBe(1);
    const v1Again = await getStudentActiveRollCall("s-1");
    expect(v1Again?.rollCall.round).toBe(1);
    expect(counts.roll_call_answers).toBe(1);
    expect(counts.trips).toBe(1);

    // Remind bumps round 1 -> 2 and clears active list
    activeRows = [{ id: "rc-1", trip_id: "trip-4", round: 2, closes_at: future, started_at: new Date().toISOString() }];
    await invalidateActiveRollCalls();
    const v2 = await getStudentActiveRollCall("s-1");
    expect(v2?.rollCall.round).toBe(2);
    expect(counts.roll_call_answers).toBe(2);
    expect(counts.trips).toBe(1); // trip display info stayed cached!

    // Close empties active list -> immediate null
    activeRows = [];
    await invalidateActiveRollCalls();
    expect(await getStudentActiveRollCall("s-1")).toBeNull();
  });

  it("re-checks a student cached as empty when a new roll call starts", async () => {
    const future = new Date(Date.now() + 600_000).toISOString();
    activeRows = [{ id: "rc-other", trip_id: "trip-9", round: 1, closes_at: future, started_at: new Date().toISOString() }];
    answerRows = [];
    const { getStudentActiveRollCall, invalidateActiveRollCalls } = await import("@/lib/boarding/roll-call");

    expect(await getStudentActiveRollCall("s-1")).toBeNull();
    expect(await getStudentActiveRollCall("s-1")).toBeNull();
    expect(counts.roll_call_answers).toBe(1);

    // New roll call starts for s-1's bus while rc-other is still active
    activeRows = [
      { id: "rc-other", trip_id: "trip-9", round: 1, closes_at: future, started_at: new Date().toISOString() },
      { id: "rc-mine", trip_id: "trip-4", round: 1, closes_at: future, started_at: new Date().toISOString() },
    ];
    answerRows = [{ roll_call_id: "rc-mine", student_id: "s-1", answer: "NO_REPLY", answered_at: null, eta_at: null, location_ok: null }];
    await invalidateActiveRollCalls();
    const view = await getStudentActiveRollCall("s-1");
    expect(view?.rollCall.id).toBe("rc-mine");
    expect(counts.roll_call_answers).toBe(2);
  });

  it("invalidates student + roaming caches on answerRollCall and fails open when Redis throws", async () => {
    const future = new Date(Date.now() + 600_000).toISOString();
    activeRows = [{ id: "rc-1", trip_id: "trip-4", bus_id: 53, status: "ACTIVE", round: 1, closes_at: future }];
    const { answerRollCall, getStudentActiveRollCall } = await import("@/lib/boarding/roll-call");
    await answerRollCall("s-1", "rc-1", { answer: "COMING" });
    expect(cacheDel).toHaveBeenCalledWith("rollcall:student:s-1");
    expect(cacheDel).toHaveBeenCalledWith("roaming:trip:trip-4");

    cacheGet.mockRejectedValueOnce(new Error("redis down"));
    cacheSet.mockRejectedValueOnce(new Error("redis down"));
    answerRows = [{ roll_call_id: "rc-1", student_id: "s-1", answer: "COMING", answered_at: null, eta_at: null, location_ok: null }];
    const res = await getStudentActiveRollCall("s-1");
    expect(res?.myAnswer.answer).toBe("COMING");
  });
});


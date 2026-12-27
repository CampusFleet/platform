import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GET/POST /api/conductor/rfid-warnings (docs/STUDENT_TRUST.md). The database, session, crew check, campus scope
 * and trust flag writers are mocked; the route + src/lib/trust/conductor-warnings.ts run for real.
 */

const FLAG_ID = "11111111-1111-4111-8111-111111111111";
const st = {
  session: null as { userId: string; role: string } | null,
  crewBuses: new Set<number>(),
  managerBuses: new Set<number>(),
  buses: [{ id: 7, bus_number: "37" }, { id: 8, bus_number: "12" }] as any[],
  flags: [] as any[],
  students: [] as any[],
  users: [] as any[],
  calls: [] as { table: string; method: string; args: any[] }[],
};

vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: async () => st.session }));
vi.mock("@/lib/gate/ingest", () => ({ crewsBusToday: async (_u: string, busId: number) => st.crewBuses.has(busId) }));
vi.mock("@/lib/security/campus-scope", () => ({
  busOutsideScope: async (_s: unknown, busId: number) => (st.managerBuses.has(busId) ? null : new Response(null, { status: 404 })),
}));
const addFlag = vi.fn(async (_input: any) => ({ id: "new-flag", created: true }));
const reviewFlag = vi.fn(async (..._a: any[]): Promise<unknown> => ({ id: "x", studentId: "stu-1", campusId: "c1", reviewStatus: "CHECKED" }));
vi.mock("@/lib/trust/flags", () => ({ addFlag: (i: any) => addFlag(i), reviewFlag: (...a: any[]) => reviewFlag(...a) }));

function rowsFor(table: string, calls: { method: string; args: any[] }[]) {
  const eq = (col: string) => calls.find((c) => c.method === "eq" && c.args[0] === col)?.args[1];
  if (table === "buses") return st.buses.filter((b) => b.id === eq("id"));
  if (table === "student_boarding_flags") {
    return st.flags.filter(
      (f) =>
        (eq("id") === undefined || f.id === eq("id")) &&
        (eq("bus_id") === undefined || f.bus_id === eq("bus_id")) &&
        (eq("kind") === undefined || f.kind === eq("kind")) &&
        (eq("review_status") === undefined || f.review_status === eq("review_status"))
    );
  }
  if (table === "students") return st.students;
  if (table === "users") return st.users;
  return [];
}

vi.mock("@/lib/supabaseClient", () => {
  const from = (table: string) => {
    const calls: { method: string; args: any[] }[] = [];
    const q: any = new Proxy(
      {},
      {
        get(_t, prop: string) {
          if (prop === "then") {
            const p = Promise.resolve({ data: rowsFor(table, calls), error: null });
            return p.then.bind(p);
          }
          if (prop === "maybeSingle") return async () => ({ data: rowsFor(table, calls)[0] ?? null, error: null });
          return (...args: any[]) => {
            calls.push({ method: prop, args });
            st.calls.push({ table, method: prop, args });
            return q;
          };
        },
      }
    );
    return q;
  };
  return { db: { from }, supabaseAdmin: { from } };
});

import { GET, POST } from "@/app/api/conductor/rfid-warnings/route";
import { istDayStartIso } from "@/lib/trust/conductor-warnings";

const get = (busId: string) => GET(new NextRequest(`http://localhost/api/conductor/rfid-warnings?busId=${busId}`));
const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/conductor/rfid-warnings", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));

const openFlag = () => ({
  id: FLAG_ID,
  student_id: "stu-1",
  bus_id: 7,
  booking_id: "bk-1",
  campus_id: "c1",
  kind: "RFID_REPEAT_TAP",
  review_status: "OPEN",
  points: 5,
  created_at: "2027-02-04T02:14:00.000Z",
  details: { firstTapAt: "2027-02-04T02:12:00.000Z", tapAt: "2027-02-04T02:14:00.000Z", seatNumber: "14", busNumber: "37", rfidCardId: "AB12" },
});

beforeEach(() => {
  st.session = { userId: "u-cond", role: "conductor" };
  st.crewBuses = new Set([7]);
  st.managerBuses = new Set();
  st.flags = [openFlag()];
  st.students = [{ id: "stu-1", full_name: "Asha Verma", student_id_code: "CSE24-001", user_id: "user-1" }];
  st.users = [{ id: "user-1", photo_url: "https://example.com/a.jpg" }];
  st.calls = [];
  addFlag.mockClear();
  reviewFlag.mockClear();
});

describe("GET /api/conductor/rfid-warnings: access", () => {
  it("401 without a session", async () => {
    st.session = null;
    expect((await get("7")).status).toBe(401);
  });

  it("400 for a bad busId", async () => {
    expect((await get("abc")).status).toBe(400);
  });

  it("crew of the bus today gets the warnings", async () => {
    const res = await get("7");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      warnings: [
        {
          flagId: FLAG_ID,
          studentId: "stu-1",
          fullName: "Asha Verma",
          studentIdCode: "CSE24-001",
          photoUrl: "https://example.com/a.jpg",
          seatNumber: "14",
          firstTapAt: "2027-02-04T02:12:00.000Z",
          tapAt: "2027-02-04T02:14:00.000Z",
          count: 1,
        },
      ],
    });
  });

  it("driver of the bus today is allowed too", async () => {
    st.session = { userId: "u-drv", role: "driver" };
    expect((await get("7")).status).toBe(200);
  });

  it("crew of another bus gets 403", async () => {
    const res = await get("8");
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/not the conductor or driver of Bus 12/);
  });

  it("transport manager of the bus's campus is allowed", async () => {
    st.session = { userId: "u-tm", role: "transport_manager" };
    st.managerBuses = new Set([7]);
    expect((await get("7")).status).toBe(200);
  });

  it("transport manager of another campus gets 403", async () => {
    st.session = { userId: "u-tm", role: "transport_manager" };
    expect((await get("7")).status).toBe(403);
  });

  it("other roles (transport admin, student) get 403", async () => {
    st.session = { userId: "u-ta", role: "transport_admin" };
    expect((await get("7")).status).toBe(403);
    st.session = { userId: "u-s", role: "student" };
    expect((await get("7")).status).toBe(403);
  });

  it("unknown bus is 404", async () => {
    expect((await get("99")).status).toBe(404);
  });
});

describe("GET /api/conductor/rfid-warnings: query and shape", () => {
  it("asks only for today's (IST) OPEN repeat taps of that bus", async () => {
    await get("7");
    const q = st.calls.filter((c) => c.table === "student_boarding_flags");
    expect(q).toContainEqual(expect.objectContaining({ method: "eq", args: ["bus_id", 7] }));
    expect(q).toContainEqual(expect.objectContaining({ method: "eq", args: ["kind", "RFID_REPEAT_TAP"] }));
    expect(q).toContainEqual(expect.objectContaining({ method: "eq", args: ["review_status", "OPEN"] }));
    expect(q.find((c) => c.method === "gte")?.args[0]).toBe("created_at");
    // Never selects points (no score material leaves the server).
    expect(String(q.find((c) => c.method === "select")?.args[0])).not.toMatch(/points/);
  });

  it("never returns a score, band or points", async () => {
    const text = JSON.stringify(await (await get("7")).json());
    expect(text).not.toMatch(/score|band|points/i);
  });

  it("missing name, photo and seat stay null (no placeholders)", async () => {
    st.students = [{ id: "stu-1", full_name: null, student_id_code: null, user_id: null }];
    st.flags = [{ ...openFlag(), details: {} }];
    const [w] = (await (await get("7")).json()).warnings;
    expect(w).toMatchObject({ fullName: null, studentIdCode: null, photoUrl: null, seatNumber: null, firstTapAt: null, tapAt: "2027-02-04T02:14:00.000Z" });
  });

  it("IST day start is 18:30 UTC of the previous day", () => {
    expect(istDayStartIso(Date.parse("2027-02-04T02:00:00Z"))).toBe("2027-02-03T18:30:00.000Z");
    expect(istDayStartIso(Date.parse("2027-02-04T19:00:00Z"))).toBe("2027-02-04T18:30:00.000Z");
  });
});

describe("POST /api/conductor/rfid-warnings", () => {
  it("400 for a bad body", async () => {
    expect((await post({ flagId: "x", result: "match" })).status).toBe(400);
    expect((await post({ flagId: FLAG_ID, result: "maybe" })).status).toBe(400);
  });

  it("match → CHECKED, no new incident", async () => {
    const res = await post({ flagId: FLAG_ID, result: "match" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(reviewFlag).toHaveBeenCalledWith(FLAG_ID, "CHECKED", "u-cond", expect.any(String));
    expect(addFlag).not.toHaveBeenCalled();
  });

  it("mismatch → CHECKED + ID_MISMATCH on the same booking and bus", async () => {
    const res = await post({ flagId: FLAG_ID, result: "mismatch" });
    expect(await res.json()).toEqual({ ok: true });
    expect(reviewFlag).toHaveBeenCalledWith(FLAG_ID, "CHECKED", "u-cond", expect.any(String));
    expect(addFlag).toHaveBeenCalledTimes(1);
    expect(addFlag.mock.calls[0][0]).toMatchObject({ studentId: "stu-1", kind: "ID_MISMATCH", busId: 7, bookingId: "bk-1", campusId: "c1" });
  });

  it("review write failed → 500 and no ID_MISMATCH", async () => {
    reviewFlag.mockResolvedValueOnce(null);
    expect((await post({ flagId: FLAG_ID, result: "mismatch" })).status).toBe(500);
    expect(addFlag).not.toHaveBeenCalled();
  });

  it("crew of another bus cannot answer (403)", async () => {
    st.crewBuses = new Set([8]);
    expect((await post({ flagId: FLAG_ID, result: "mismatch" })).status).toBe(403);
    expect(reviewFlag).not.toHaveBeenCalled();
    expect(addFlag).not.toHaveBeenCalled();
  });

  it("manager of the campus can answer", async () => {
    st.session = { userId: "u-tm", role: "transport_manager" };
    st.managerBuses = new Set([7]);
    expect((await post({ flagId: FLAG_ID, result: "match" })).status).toBe(200);
    expect(reviewFlag).toHaveBeenCalledWith(FLAG_ID, "CHECKED", "u-tm", expect.any(String));
  });

  it("an already answered warning is left alone", async () => {
    st.flags = [{ ...openFlag(), review_status: "CHECKED" }];
    expect(await (await post({ flagId: FLAG_ID, result: "mismatch" })).json()).toEqual({ ok: true });
    expect(reviewFlag).not.toHaveBeenCalled();
    expect(addFlag).not.toHaveBeenCalled();
  });

  it("404 for an unknown flag or another kind", async () => {
    st.flags = [{ ...openFlag(), kind: "FAKE_GPS" }];
    expect((await post({ flagId: FLAG_ID, result: "match" })).status).toBe(404);
    st.flags = [];
    expect((await post({ flagId: FLAG_ID, result: "match" })).status).toBe(404);
  });

  it("response never carries a score", async () => {
    const text = JSON.stringify(await (await post({ flagId: FLAG_ID, result: "mismatch" })).json());
    expect(text).not.toMatch(/score|band|points/i);
  });
});

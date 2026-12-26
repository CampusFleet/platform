import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Student RFID self-link (docs/DEVICE_SETUP_SPLIT.md "Student self-link API"): eligibility, claims (one per bus,
 * 3 per hour), and the reader ingest linking the next unknown card whose own tap time is inside the claim window.
 * Real self-link.ts, ingest.ts and route; database, Redis, policy, booking lookups and the card RPC are faked.
 */

const NOW = Date.parse("2026-12-28T02:30:00Z"); // Monday 08:00 IST

// ── In-memory database (eq / is / in filters) ──
const tables: Record<string, any[]> = {};
function builder(table: string) {
  const filters: ((r: any) => boolean)[] = [];
  let single = false;
  const b: any = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => String(r[c]) === String(v)), b),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.map(String).includes(String(r[c]))), b),
    limit: () => b,
    maybeSingle: () => ((single = true), b),
    upsert: async () => ({ error: null }),
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
      const out = (tables[table] || []).filter((r) => filters.every((f) => f(r)));
      return Promise.resolve({ data: single ? out[0] ?? null : out, error: null }).then(resolve, reject);
    },
  };
  return b;
}
vi.mock("@/lib/supabaseClient", () => ({ db: { from: (t: string) => builder(t) }, supabaseAdmin: { from: (t: string) => builder(t) } }));

// ── Fake Redis: get / set (nx, ex) / del / incr / expire ──
const kv = new Map<string, unknown>();
vi.mock("@/lib/redis", () => ({
  redis: {
    get: vi.fn(async (k: string) => (kv.has(k) ? kv.get(k) : null)),
    set: vi.fn(async (k: string, v: unknown, o?: { nx?: boolean }) => {
      if (o?.nx && kv.has(k)) return null;
      kv.set(k, v);
      return "OK";
    }),
    del: vi.fn(async (k: string) => (kv.delete(k) ? 1 : 0)),
    incr: vi.fn(async (k: string) => {
      const n = Number(kv.get(k) ?? 0) + 1;
      kv.set(k, n);
      return n;
    }),
    expire: vi.fn(async () => 1),
  },
  cacheSet: vi.fn(async () => true),
  cacheGet: vi.fn(async () => null),
}));

// ── RFID live per bus; the reader policy for ingest ──
const live = { buses: new Set<number>([44]) };
const policy = { locks: { gps: true, gpsRadiusM: 100, faceId: false, faceIdBusIds: [] as number[], rfid: true, rfidBusIds: [] as number[], dynamicQr: false } };
vi.mock("@/lib/attendance/server-policy", () => ({
  isRfidLiveForBus: vi.fn(async (b: unknown) => live.buses.has(Number(b))),
  getAttendancePolicy: vi.fn(async () => policy),
}));

const rides = new Map<string, any>();
const marked: any[] = [];
vi.mock("@/lib/boarding/check-in", () => ({
  findRideNow: vi.fn(async (studentId: string) => rides.get(studentId) ?? null),
  markBoardedOnce: vi.fn(async (input: any) => {
    marked.push(input);
    return { alreadyBoarded: false, busNumber: input.ride.busNumber, seatNumber: "14", shiftName: "Morning Pick-Up" };
  }),
}));

// assign_rfid_card(force = false): CONFLICT when another student holds the card.
const unknown: any[] = [];
const assignCard = vi.fn(async (_session: any, input: { studentId: string; rfidCardId: string }) => {
  const holder = tables.students.find((s) => s.rfid_card_id === input.rfidCardId && s.id !== input.studentId);
  if (holder) return { ok: false, status: 409, conflict: true, message: "taken", existingHolder: null };
  tables.students.find((s) => s.id === input.studentId).rfid_card_id = input.rfidCardId;
  return { ok: true, message: "ok", student: { id: input.studentId, fullName: "x", studentIdCode: null, rfidCardId: input.rfidCardId } };
});
vi.mock("@/lib/rfid-reader/cards", () => ({
  SELF_LINK_ACTION: "RFID_CARD_SELF_LINKED",
  assignCard: (s: any, i: any) => assignCard(s, i),
  recordUnknownCard: vi.fn(async (campus: string, c: any) => unknown.push({ campus, ...c })),
}));
const audits: any[] = [];
vi.mock("@/lib/audit/log", () => ({ writeAudit: vi.fn(async (actor: any, entry: any) => (audits.push({ actor, entry }), true)) }));
const notes: any[] = [];
vi.mock("@/lib/notifications/notify", () => ({ notifyUsers: vi.fn(async (ids: string[], input: any) => (notes.push({ ids, input }), { inserted: ids.length })) }));
vi.mock("@/lib/gate/device-auth", () => ({ touchDevice: vi.fn(async () => {}) }));
const session = { current: { userId: "u-1", role: "student" } as null | { userId: string; role: string } };
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn(async () => session.current) }));
vi.mock("@/lib/security/actor", () => ({
  resolveActingStudentId: vi.fn(async (s: { userId: string }) => ({ studentId: tables.students.find((x) => x.user_id === s.userId)?.id ?? null, isStaff: false })),
}));

import { cancelClaim, claimStatus, consumeClaimForTap, linkEligibility, linkStatus, openClaim, studentLinkBus } from "@/lib/rfid-reader/self-link";
import { handleReaderReport } from "@/lib/rfid-reader/ingest";

const device = { id: "dev-1", device_mac: "24:6F:28:AB:CD:EF", kind: "ESP32_RFID" as const, bus_id: 44, door: "BOTH" as const, key_version: 2, revoked_at: null };
const NEW_CARD = "04A22B1A5C3E80";
const report = (taps: { seq: number; uid: string; at: number }[]) => ({ firmware: "1.0.0", readerOk: true, taps });
const ride = (busId: number) => ({ bookingId: "res-1", status: "CONFIRMED", busId, busNumber: String(busId === 44 ? 37 : 45), shiftId: "s1", shiftName: "Morning Pick-Up", seatNumber: null, tripId: "trip-1", departs: "08:15 AM" });

beforeEach(() => {
  kv.clear();
  tables.students = [
    { id: "st-1", user_id: "u-1", full_name: "Riya Negi", student_id_code: "GEHU-1042", class_id: "cls-1", rfid_card_id: null, transport_access_suspended: false, campus_id: "c1" },
    { id: "st-2", user_id: "u-2", full_name: "Aman Rawat", student_id_code: "GEHU-2001", class_id: "cls-1", rfid_card_id: null, transport_access_suspended: false, campus_id: "c1" },
    { id: "st-3", user_id: "u-3", full_name: "Holder", student_id_code: null, class_id: "cls-9", rfid_card_id: "DEADBEEF", transport_access_suspended: false, campus_id: "c1" },
  ];
  tables.shift_demands = [{ class_id: "cls-1", day_of_week: "MONDAY", assigned_bus_id: 44, is_today_off: false }];
  tables.buses = [
    { id: 44, bus_number: 37, campus_id: "c1" },
    { id: 45, bus_number: 45, campus_id: "c1" },
  ];
  tables.users = [
    { id: "eng-1", role: "transport_engineer", campus_id: "c1" },
    { id: "eng-2", role: "transport_engineer", campus_id: "c2" },
  ];
  live.buses = new Set([44]);
  policy.locks.rfid = true;
  policy.locks.rfidBusIds = [];
  rides.clear();
  marked.length = 0;
  unknown.length = 0;
  audits.length = 0;
  notes.length = 0;
  assignCard.mockClear();
  session.current = { userId: "u-1", role: "student" };
});

describe("link bus and eligibility", () => {
  it("allocated bus of the class today, else the bus of the ride now", async () => {
    expect(await studentLinkBus("st-1", NOW)).toEqual({ busId: 44, busNumber: "37" });
    tables.shift_demands = [];
    expect(await studentLinkBus("st-1", NOW)).toBeNull();
    rides.set("st-1", ride(45));
    expect(await studentLinkBus("st-1", NOW)).toEqual({ busId: 45, busNumber: "45" });
  });

  it("eligible only with no card, a link bus and RFID live on it", async () => {
    expect(await linkEligibility("st-1", NOW)).toEqual({ eligible: true, busId: 44, busNumber: "37" });
    expect(await linkEligibility("st-3", NOW)).toEqual({ eligible: false }); // has a card (and no bus)
    tables.students[0].rfid_card_id = "11223344";
    expect(await linkEligibility("st-1", NOW)).toEqual({ eligible: false });
    tables.students[0].rfid_card_id = null;
    live.buses = new Set();
    expect(await linkEligibility("st-1", NOW)).toEqual({ eligible: false });
    live.buses = new Set([44]);
    tables.shift_demands = [];
    expect(await linkEligibility("st-1", NOW)).toEqual({ eligible: false });
  });

  it("not eligible → POST 403 NOT_ELIGIBLE", async () => {
    live.buses = new Set();
    expect(await openClaim("st-1", NOW)).toMatchObject({ ok: false, status: 403, code: "NOT_ELIGIBLE" });
  });
});

describe("claims", () => {
  it("one open claim per bus; the same student gets their claim back", async () => {
    const a = await openClaim("st-1", NOW);
    expect(a).toEqual({ ok: true, busNumber: "37", expiresAt: new Date(NOW + 120_000).toISOString() });
    expect(await openClaim("st-1", NOW + 1000)).toEqual(a);
    expect(await openClaim("st-2", NOW + 1000)).toMatchObject({ ok: false, status: 409, code: "BUS_BUSY" });
    expect(await claimStatus("st-1", NOW + 1000)).toEqual({ state: "waiting", expiresAt: a.ok ? a.expiresAt : "" });
    expect(await claimStatus("st-1", NOW + 121_000)).toMatchObject({ state: "expired" });
  });

  it("3 claims per student per hour", async () => {
    for (let i = 0; i < 3; i++) {
      expect((await openClaim("st-1", NOW + i)).ok).toBe(true);
      expect(await cancelClaim("st-1", NOW + i)).toBe(true);
    }
    expect(await openClaim("st-1", NOW + 10)).toMatchObject({ ok: false, status: 429, code: "RATE_LIMITED" });
    // The refused try did not keep the bus.
    expect((await openClaim("st-2", NOW + 20)).ok).toBe(true);
  });

  it("cancel frees the bus and later taps do not link", async () => {
    await openClaim("st-1", NOW);
    expect(await cancelClaim("st-1", NOW + 1000)).toBe(true);
    expect(await consumeClaimForTap(44, NEW_CARD, NOW + 2000)).toBeNull();
    expect((await openClaim("st-2", NOW + 3000)).ok).toBe(true);
  });
});

describe("reader taps link the card", () => {
  it("tap inside the window → linked, audited, engineer notified, then normal boarding", async () => {
    rides.set("st-1", ride(44));
    await openClaim("st-1", NOW);
    const r = await handleReaderReport(device, report([{ seq: 1, uid: NEW_CARD, at: NOW + 30_000 }]), {}, NOW + 31_000);
    expect(r.results).toEqual([{ seq: 1, outcome: "BOARDED" }]);
    expect(tables.students[0].rfid_card_id).toBe(NEW_CARD);
    expect(assignCard).toHaveBeenCalledWith(expect.objectContaining({ role: "student", userId: "u-1" }), { studentId: "st-1", rfidCardId: NEW_CARD });
    expect(assignCard.mock.calls[0][1]).not.toHaveProperty("forceReassign");
    expect(marked[0]).toMatchObject({ kind: "rfid", studentId: "st-1" });
    expect(audits[0].entry).toMatchObject({ action: "RFID_CARD_SELF_LINKED", entityId: "st-1", newValue: { studentId: "st-1", rfidCardId: NEW_CARD, busNumber: "37" } });
    expect(notes[0].ids).toEqual(["eng-1"]);
    expect(notes[0].input.message).toContain("Bus 37");
    expect(await claimStatus("st-1", NOW + 32_000)).toMatchObject({ state: "linked" });
    expect(unknown).toHaveLength(0);
    // GET still shows the result after the card is saved.
    expect(await linkStatus("st-1", NOW + 32_000)).toMatchObject({ eligible: true, busNumber: "37", claim: { state: "linked" } });
  });

  it("no ride now after the link → NO_RIDE (the card stays linked)", async () => {
    await openClaim("st-1", NOW);
    const r = await handleReaderReport(device, report([{ seq: 1, uid: NEW_CARD, at: NOW + 5000 }]), {}, NOW + 6000);
    expect(r.results[0].outcome).toBe("NO_RIDE");
    expect(tables.students[0].rfid_card_id).toBe(NEW_CARD);
  });

  it("tap outside the window → unknown card, nothing linked", async () => {
    await openClaim("st-1", NOW);
    const before = await handleReaderReport(device, report([{ seq: 1, uid: NEW_CARD, at: NOW - 5000 }]), {}, NOW + 1000);
    const after = await handleReaderReport(device, report([{ seq: 2, uid: NEW_CARD, at: NOW + 121_000 }]), {}, NOW + 122_000);
    expect([before.results[0].outcome, after.results[0].outcome]).toEqual(["UNKNOWN_CARD", "UNKNOWN_CARD"]);
    expect(assignCard).not.toHaveBeenCalled();
    expect(tables.students[0].rfid_card_id).toBeNull();
  });

  it("late report: tap time inside the window, report 5 minutes later → linked", async () => {
    rides.set("st-1", ride(44));
    await openClaim("st-1", NOW);
    const r = await handleReaderReport(device, report([{ seq: 1, uid: NEW_CARD, at: NOW + 60_000 }]), {}, NOW + 6 * 60_000);
    expect(r.results[0].outcome).toBe("BOARDED");
    expect(tables.students[0].rfid_card_id).toBe(NEW_CARD);
  });

  it("card held by another student is never moved; the claim fails with CARD_TAKEN", async () => {
    // Two accounts on the card make it "unknown" to ingest, so the claim sees it and the RPC refuses it.
    tables.students.push({ id: "st-4", user_id: "u-4", full_name: "Twin", student_id_code: null, class_id: null, rfid_card_id: "DEADBEEF", transport_access_suspended: false, campus_id: "c1" });
    await openClaim("st-1", NOW);
    const r = await handleReaderReport(device, report([{ seq: 1, uid: "DEADBEEF", at: NOW + 1000 }]), {}, NOW + 2000);
    expect(r.results[0].outcome).toBe("UNKNOWN_CARD");
    expect(tables.students[0].rfid_card_id).toBeNull();
    expect(await claimStatus("st-1", NOW + 3000)).toMatchObject({ state: "failed", reason: "CARD_TAKEN" });
    expect(audits).toHaveLength(0);
  });

  it("a card with one holder boards that holder and leaves the claim open", async () => {
    rides.set("st-3", ride(44));
    await openClaim("st-1", NOW);
    const r = await handleReaderReport(device, report([{ seq: 1, uid: "DEADBEEF", at: NOW + 1000 }]), {}, NOW + 2000);
    expect(r.results[0].outcome).toBe("BOARDED");
    expect(assignCard).not.toHaveBeenCalled();
    expect(await claimStatus("st-1", NOW + 3000)).toMatchObject({ state: "waiting" });
  });

  it("a claim links one card only", async () => {
    await openClaim("st-1", NOW);
    const r = await handleReaderReport(device, report([{ seq: 1, uid: NEW_CARD, at: NOW + 1000 }, { seq: 2, uid: "A1B2C3D4", at: NOW + 2000 }]), {}, NOW + 3000);
    expect(r.results.map((x) => x.outcome)).toEqual(["NO_RIDE", "UNKNOWN_CARD"]);
    expect(assignCard).toHaveBeenCalledTimes(1);
    expect(tables.students[0].rfid_card_id).toBe(NEW_CARD);
  });

  it("RFID off on the bus → no link (tap is OFF)", async () => {
    await openClaim("st-1", NOW);
    policy.locks.rfid = false;
    const r = await handleReaderReport(device, report([{ seq: 1, uid: NEW_CARD, at: NOW + 1000 }]), {}, NOW + 2000);
    expect(r.results[0].outcome).toBe("OFF");
    expect(assignCard).not.toHaveBeenCalled();
  });
});

describe("GET/POST/DELETE /api/students/rfid-link", () => {
  const req = (method: string) => new Request("http://x/api/students/rfid-link", { method }) as any;
  // The route uses the real clock: the class has its bus every day.
  beforeEach(() => {
    tables.shift_demands = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"].map((d) => ({ class_id: "cls-1", day_of_week: d, assigned_bus_id: 44, is_today_off: false }));
  });
  it("eligible flow: status, open, busy for others, cancel", async () => {
    const route = await import("@/app/api/students/rfid-link/route");
    expect(await (await route.GET(req("GET"))).json()).toEqual({ eligible: true, busNumber: "37", claim: null });
    const open = await route.POST(req("POST"));
    expect(open.status).toBe(200);
    expect(await open.json()).toMatchObject({ ok: true, busNumber: "37" });
    expect((await (await route.GET(req("GET"))).json()).claim).toMatchObject({ state: "waiting" });
    session.current = { userId: "u-2", role: "student" };
    const busy = await route.POST(req("POST"));
    expect(busy.status).toBe(409);
    expect(await busy.json()).toMatchObject({ code: "BUS_BUSY" });
    session.current = { userId: "u-1", role: "student" };
    expect(await (await route.DELETE(req("DELETE"))).json()).toEqual({ ok: true, cancelled: true });
  });
  it("not eligible → { eligible: false }, POST 403; staff refused", async () => {
    const route = await import("@/app/api/students/rfid-link/route");
    live.buses = new Set();
    expect(await (await route.GET(req("GET"))).json()).toEqual({ eligible: false });
    const r = await route.POST(req("POST"));
    expect(r.status).toBe(403);
    expect(await r.json()).toMatchObject({ code: "NOT_ELIGIBLE" });
    session.current = { userId: "eng-1", role: "transport_engineer" };
    expect((await route.GET(req("GET"))).status).toBe(403);
    session.current = null;
    expect((await route.GET(req("GET"))).status).toBe(401);
  });
});

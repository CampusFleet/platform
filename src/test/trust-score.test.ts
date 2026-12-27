import { beforeEach, describe, expect, it, vi } from "vitest";
/**
 * Student trust score (docs/STUDENT_TRUST.md): settings defaults and limits, score math (window, excused, floor 0,
 * bands), addFlag (points copied, dedupe per trip / 10 minutes, bump, never throws) and the once-per-drop
 * "Student needs a call" notification.
 */
const st = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>,
  redis: new Map<string, string>(),
  cache: new Map<string, unknown>(),
  trustScore: null as unknown,
  notified: [] as { ids: string[]; input: any }[],
  insertError: null as null | { code: string; message: string },
  readThrows: false,
  seq: 0,
}));
vi.mock("@/lib/supabaseClient", () => {
  const builder = (table: string) => {
    const filters: ((r: any) => boolean)[] = [];
    let single = false;
    let op: { kind: "select" } | { kind: "insert"; row: any } | { kind: "update"; patch: any } = { kind: "select" };
    let sortBy: { c: string; asc: boolean } | null = null;
    const b: any = {
      select: () => b,
      eq: (c: string, v: unknown) => (filters.push((r) => String(r[c]) === String(v)), b),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.map(String).includes(String(r[c]))), b),
      gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b),
      order: (c: string, o?: { ascending?: boolean }) => ((sortBy = { c, asc: o?.ascending !== false }), b),
      limit: () => b,
      maybeSingle: () => ((single = true), b),
      single: () => ((single = true), b),
      insert: (row: any) => ((op = { kind: "insert", row }), b),
      update: (patch: any) => ((op = { kind: "update", patch }), b),
      then: (resolve: any, reject?: any) => {
        const run = () => {
          if (st.readThrows && table === "student_boarding_flags") throw new Error("db down");
          const rows = (st.tables[table] ||= []);
          if (op.kind === "insert") {
            if (st.insertError) return { data: null, error: st.insertError };
            const row = { id: `f${++st.seq}`, review_status: "OPEN", details: {}, ...op.row };
            rows.push(row);
            return { data: row, error: null };
          }
          let out = rows.filter((r) => filters.every((f) => f(r)));
          if (op.kind === "update") {
            const patch = op.patch;
            out.forEach((r) => Object.assign(r, patch));
          }
          if (sortBy) {
            const { c, asc } = sortBy;
            out = [...out].sort((x, y) => (String(x[c]) < String(y[c]) ? -1 : 1) * (asc ? 1 : -1));
          }
          return { data: single ? out[0] ?? null : out, error: null };
        };
        return Promise.resolve().then(run).then(resolve, reject);
      },
    };
    return b;
  };
  return { db: { from: builder }, supabaseAdmin: { from: builder } };
});
vi.mock("@/lib/redis", () => ({
  redis: {
    set: async (k: string, v: string, o?: { nx?: boolean }) => {
      if (o?.nx && st.redis.has(k)) return null;
      st.redis.set(k, v);
      return "OK";
    },
    del: async (k: string) => (st.redis.delete(k) ? 1 : 0),
  },
  cacheGet: async (k: string) => st.cache.get(k) ?? null,
  cacheSet: async (k: string, v: unknown) => (st.cache.set(k, v), true),
  cacheDel: async (k: string) => (st.cache.delete(k), true),
}));
vi.mock("@/lib/settings/campus-of", () => ({ campusOfStudent: async (id: string) => (st.tables.students || []).find((s) => s.id === id)?.campus_id ?? null }));
vi.mock("@/lib/settings/transport-settings", () => ({ readTransportSettings: async () => ({ trust_score: st.trustScore }) }));
vi.mock("@/lib/notifications/notify", () => ({ notifyUsers: async (ids: string[], input: any) => (st.notified.push({ ids, input }), { inserted: ids.length }) }));

import { DEFAULT_TRUST_SETTINGS, TRUST_KINDS, forgetTrustSettings, normalizeTrustSettings, trustSettingsFor } from "@/lib/trust/settings";
import { bandOf, campusScores, scoreFromFlags, studentScore } from "@/lib/trust/score";
import { addFlag, reviewFlag } from "@/lib/trust/flags";
import { checkContactDrop, contactNotifiedKey } from "@/lib/trust/notify";

const NOW = Date.parse("2027-02-04T03:00:00Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const flag = (points: number, ageDays: number, review_status = "OPEN") => ({ points, created_at: iso(NOW - ageDays * DAY), review_status });

beforeEach(() => {
  st.tables = {
    students: [
      { id: "s1", user_id: "u-s1", full_name: "Riya Negi", student_id_code: "GEHU-1042", campus_id: "c1" },
      { id: "s2", user_id: "u-s2", full_name: "Aman Rawat", student_id_code: "GEHU-2001", campus_id: "c1" },
    ],
    users: [
      { id: "u-s1", phone: "+919800000001", photo_url: "/api/biometrics/portrait/u-s1?k=x", full_name: "Riya Negi" },
      { id: "u-s2", phone: null, photo_url: null, full_name: "Aman Rawat" },
      { id: "tm1", role: "transport_manager", campus_id: "c1" },
      { id: "ta1", role: "transport_admin", campus_id: "c1" },
      { id: "tm2", role: "transport_manager", campus_id: "c2" },
    ],
    buses: [{ id: 44, bus_number: 37 }],
    student_boarding_flags: [],
  };
  st.redis.clear();
  st.cache.clear();
  st.trustScore = null;
  st.notified = [];
  st.insertError = null;
  st.readThrows = false;
  st.seq = 0;
});

describe("settings", () => {
  it("defaults per the contract", () => {
    expect(TRUST_KINDS).toEqual(["RFID_REPEAT_TAP", "WRONG_BUS", "FAKE_GPS", "DOOR_CODE_FAR", "ID_MISMATCH", "FACE_SPOOF"]);
    expect(normalizeTrustSettings(null)).toEqual({
      windowDays: 90,
      watchBelow: 80,
      contactBelow: 50,
      points: { RFID_REPEAT_TAP: 5, WRONG_BUS: 5, FAKE_GPS: 15, DOOR_CODE_FAR: 15, ID_MISMATCH: 20, FACE_SPOOF: 25 },
    });
    expect(normalizeTrustSettings("x")).toEqual(DEFAULT_TRUST_SETTINGS);
  });
  it("keeps valid values and falls back per field outside the limits", () => {
    expect(normalizeTrustSettings({ windowDays: 30, watchBelow: 70, contactBelow: 40, points: { FAKE_GPS: 40, WRONG_BUS: 0 } })).toMatchObject({
      windowDays: 30,
      watchBelow: 70,
      contactBelow: 40,
      points: { FAKE_GPS: 40, WRONG_BUS: 0, FACE_SPOOF: 25 },
    });
    expect(normalizeTrustSettings({ windowDays: 6 }).windowDays).toBe(90);
    expect(normalizeTrustSettings({ windowDays: 366 }).windowDays).toBe(90);
    expect(normalizeTrustSettings({ windowDays: 7.5 }).windowDays).toBe(90);
    expect(normalizeTrustSettings({ windowDays: 365 }).windowDays).toBe(365);
    expect(normalizeTrustSettings({ points: { FAKE_GPS: 101, ID_MISMATCH: -1 } }).points).toMatchObject({ FAKE_GPS: 15, ID_MISMATCH: 20 });
  });
  it("thresholds need 0 < contactBelow < watchBelow ≤ 100, else both defaults", () => {
    expect(normalizeTrustSettings({ watchBelow: 50, contactBelow: 50 })).toMatchObject({ watchBelow: 80, contactBelow: 50 });
    expect(normalizeTrustSettings({ watchBelow: 101, contactBelow: 50 })).toMatchObject({ watchBelow: 80, contactBelow: 50 });
    expect(normalizeTrustSettings({ watchBelow: 60, contactBelow: 0 })).toMatchObject({ watchBelow: 80, contactBelow: 50 });
    expect(normalizeTrustSettings({ watchBelow: 100, contactBelow: 1 })).toMatchObject({ watchBelow: 100, contactBelow: 1 });
  });
  it("reads the campus value, caches it under trust:settings:<campus>, and forgets it", async () => {
    st.trustScore = { windowDays: 30 };
    expect((await trustSettingsFor("c1")).windowDays).toBe(30);
    expect(st.cache.has("trust:settings:c1")).toBe(true);
    st.trustScore = { windowDays: 60 };
    expect((await trustSettingsFor("c1")).windowDays).toBe(30);
    await forgetTrustSettings("c1");
    expect((await trustSettingsFor("c1")).windowDays).toBe(60);
  });
});

describe("score", () => {
  const s = normalizeTrustSettings(null);
  it("100 minus the points in the window, excused ones given back", () => {
    expect(scoreFromFlags([], s, NOW)).toBe(100);
    expect(scoreFromFlags([flag(15, 1), flag(5, 10, "CHECKED"), flag(20, 30, "CONFIRMED")], s, NOW)).toBe(60);
    expect(scoreFromFlags([flag(15, 1), flag(25, 2, "EXCUSED")], s, NOW)).toBe(85);
  });
  it("the window applies at once (older incidents drop out)", () => {
    expect(scoreFromFlags([flag(25, 89), flag(25, 91)], s, NOW)).toBe(75);
    expect(scoreFromFlags([flag(25, 89), flag(25, 91)], { ...s, windowDays: 30 }, NOW)).toBe(100);
  });
  it("never below 0", () => {
    expect(scoreFromFlags([flag(100, 1), flag(100, 2)], s, NOW)).toBe(0);
  });
  it("bands: good ≥ watchBelow, watch ≥ contactBelow, else contact", () => {
    expect(bandOf(100, s)).toBe("good");
    expect(bandOf(80, s)).toBe("good");
    expect(bandOf(79, s)).toBe("watch");
    expect(bandOf(50, s)).toBe("watch");
    expect(bandOf(49, s)).toBe("contact");
    expect(bandOf(0, s)).toBe("contact");
  });
  it("campusScores lists students with incidents, lowest score first", async () => {
    st.tables.student_boarding_flags = [
      { id: "a", student_id: "s1", campus_id: "c1", bus_id: 44, kind: "FAKE_GPS", points: 15, created_at: iso(NOW - DAY), review_status: "OPEN" },
      { id: "b", student_id: "s2", campus_id: "c1", bus_id: null, kind: "FACE_SPOOF", points: 25, created_at: iso(NOW - 2 * DAY), review_status: "CONFIRMED" },
      { id: "c", student_id: "s2", campus_id: "c1", bus_id: null, kind: "WRONG_BUS", points: 5, created_at: iso(NOW - 3 * DAY), review_status: "EXCUSED" },
      { id: "d", student_id: "s3", campus_id: "c2", bus_id: null, kind: "WRONG_BUS", points: 5, created_at: iso(NOW - DAY), review_status: "OPEN" },
    ];
    const rows = await campusScores("c1", NOW);
    expect(rows.map((r) => [r.studentId, r.score, r.band, r.openCount])).toEqual([
      ["s2", 75, "watch", 0],
      ["s1", 85, "good", 1],
    ]);
    expect(rows[1]).toMatchObject({ fullName: "Riya Negi", studentIdCode: "GEHU-1042", phone: "+919800000001", busNumber: "37", lastIncidentAt: iso(NOW - DAY) });
    expect(await campusScores("c9", NOW)).toEqual([]);
  });
});

describe("addFlag", () => {
  it("copies the campus points onto the incident and looks up the campus", async () => {
    st.trustScore = { points: { FAKE_GPS: 30 } };
    const r = await addFlag({ studentId: "s1", kind: "FAKE_GPS", busId: 44, bookingId: "bk1", details: { source: "gps" } }, NOW);
    expect(r).toEqual({ id: "f1", created: true });
    expect(st.tables.student_boarding_flags[0]).toMatchObject({ student_id: "s1", campus_id: "c1", bus_id: 44, booking_id: "bk1", kind: "FAKE_GPS", points: 30, details: { source: "gps" } });
    // Later setting changes affect new incidents only.
    st.trustScore = { points: { FAKE_GPS: 10 } };
    await forgetTrustSettings("c1");
    await addFlag({ studentId: "s1", kind: "FAKE_GPS", bookingId: "bk2" }, NOW);
    expect(st.tables.student_boarding_flags.map((f) => f.points)).toEqual([30, 10]);
  });
  it("one incident per kind per trip; bump counts repeats", async () => {
    const input = { studentId: "s1", kind: "RFID_REPEAT_TAP" as const, bookingId: "bk1", bump: true, details: { firstTapAt: "07:42", tapAt: "07:44" } };
    expect(await addFlag(input, NOW)).toEqual({ id: "f1", created: true });
    expect(await addFlag({ ...input, details: { firstTapAt: "later", tapAt: "07:50" } }, NOW)).toEqual({ id: "f1", created: false });
    expect(await addFlag({ ...input, details: { tapAt: "07:55" } }, NOW)).toEqual({ id: "f1", created: false });
    expect(st.tables.student_boarding_flags).toHaveLength(1);
    expect(st.tables.student_boarding_flags[0].details).toEqual({ firstTapAt: "07:42", tapAt: "07:55", count: 3 });
    // Another kind or another trip is a new incident; without bump nothing changes.
    expect((await addFlag({ studentId: "s1", kind: "WRONG_BUS", bookingId: "bk1" }, NOW))?.created).toBe(true);
    expect((await addFlag({ studentId: "s1", kind: "RFID_REPEAT_TAP", bookingId: "bk2" }, NOW))?.created).toBe(true);
    expect(await addFlag({ studentId: "s1", kind: "WRONG_BUS", bookingId: "bk1" }, NOW)).toEqual({ id: "f2", created: false });
    expect(st.tables.student_boarding_flags[1].details).toEqual({});
  });
  it("without a booking: one per kind per student per 10 minutes", async () => {
    expect((await addFlag({ studentId: "s1", kind: "FACE_SPOOF" }, NOW))?.created).toBe(true);
    expect((await addFlag({ studentId: "s1", kind: "FACE_SPOOF" }, NOW + 9 * 60_000))?.created).toBe(false);
    expect((await addFlag({ studentId: "s1", kind: "FACE_SPOOF" }, NOW + 11 * 60_000))?.created).toBe(true);
    expect((await addFlag({ studentId: "s2", kind: "FACE_SPOOF" }, NOW))?.created).toBe(true);
  });
  it("never throws: null on any error", async () => {
    st.readThrows = true;
    await expect(addFlag({ studentId: "s1", kind: "FAKE_GPS", bookingId: "bk1" }, NOW)).resolves.toBeNull();
    st.readThrows = false;
    st.insertError = { code: "23503", message: "fk" };
    await expect(addFlag({ studentId: "s1", kind: "FAKE_GPS", bookingId: "bk1" }, NOW)).resolves.toBeNull();
    await expect(addFlag({ studentId: "", kind: "FAKE_GPS" } as any, NOW)).resolves.toBeNull();
  });
});

describe("contact notification", () => {
  it("notifies managers and admins of the campus once per drop below contactBelow", async () => {
    // 25 + 20 = 45 lost → 55 (watch): no notification yet.
    await addFlag({ studentId: "s1", kind: "FACE_SPOOF", bookingId: "bk1" });
    await addFlag({ studentId: "s1", kind: "ID_MISMATCH", bookingId: "bk1" });
    expect(st.notified).toHaveLength(0);
    // + 15 → 40 (contact): one notification to each role, with its own link.
    await addFlag({ studentId: "s1", kind: "FAKE_GPS", bookingId: "bk1" });
    expect(st.notified).toHaveLength(2);
    expect(st.notified[0]).toMatchObject({ ids: ["tm1"], input: { type: "STUDENT_TRUST_LOW", url: "/transport-manager/student-trust?student=s1" } });
    expect(st.notified[1]).toMatchObject({ ids: ["ta1"], input: { type: "STUDENT_TRUST_LOW", url: "/transport-admin/student-trust?student=s1" } });
    expect(st.notified[0].input.message).not.toMatch(/trip/i);
    expect(st.redis.has(contactNotifiedKey("s1"))).toBe(true);
    // Another incident while still low: no second notification.
    await addFlag({ studentId: "s1", kind: "DOOR_CODE_FAR", bookingId: "bk1" });
    expect(st.notified).toHaveLength(2);
  });
  it("the mark clears when the score is back at or above contactBelow, so a new drop notifies again", async () => {
    await addFlag({ studentId: "s1", kind: "FACE_SPOOF", bookingId: "bk1" });
    await addFlag({ studentId: "s1", kind: "ID_MISMATCH", bookingId: "bk1" });
    const r = await addFlag({ studentId: "s1", kind: "FAKE_GPS", bookingId: "bk1" });
    expect(st.notified).toHaveLength(2);
    // Excusing the spoof gives 25 back → 65.
    const reviewed = await reviewFlag(st.tables.student_boarding_flags[0].id, "EXCUSED", "tm1", "Called, phone camera glitch");
    expect(reviewed).toMatchObject({ studentId: "s1", campusId: "c1", reviewStatus: "EXCUSED" });
    expect(st.tables.student_boarding_flags[0]).toMatchObject({ review_status: "EXCUSED", reviewed_by: "tm1", note: "Called, phone camera glitch" });
    expect((await studentScore("s1")).score).toBe(65);
    expect(st.redis.has(contactNotifiedKey("s1"))).toBe(false);
    expect(r?.created).toBe(true);
    await addFlag({ studentId: "s1", kind: "DOOR_CODE_FAR", bookingId: "bk1" }); // 50 → watch
    expect(st.notified).toHaveLength(2);
    await addFlag({ studentId: "s1", kind: "WRONG_BUS", bookingId: "bk1" }); // 45 → contact again
    expect(st.notified).toHaveLength(4);
  });
  it("checkContactDrop never throws", async () => {
    st.readThrows = true;
    await expect(checkContactDrop("s1", "c1")).resolves.toBe(false);
  });
  it("reviewFlag returns null for an unknown flag", async () => {
    expect(await reviewFlag("nope", "CONFIRMED", "tm1")).toBeNull();
  });
});

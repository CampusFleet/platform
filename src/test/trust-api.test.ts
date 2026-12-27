import { beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

/**
 * Student trust staff API (docs/STUDENT_TRUST.md "API") over an in-memory database: list order and filters, the
 * "Contacted" review changing the score, role and campus access, PATCH settings (transport admin only, limits).
 * The score, settings and review code are real; the database, Redis, audit log and notifications are fakes.
 */

const session = { current: null as null | { userId: string; role: string; fullName?: string } };
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn(async () => session.current), getSession: vi.fn(async () => session.current) }));
vi.mock("@/lib/redis", () => ({
  redis: null,
  cacheGet: vi.fn(async () => null),
  cacheSet: vi.fn(async () => true),
  cacheDel: vi.fn(async () => true),
  invalidateCachedUserRole: vi.fn(async () => {}),
  setCachedUserRole: vi.fn(async () => {}),
}));
const audit = vi.hoisted(() => ({ rows: [] as any[] }));
vi.mock("@/lib/audit/log", () => ({
  actorFromSession: (s: any) => ({ userId: s?.userId ?? null, role: s?.role ?? "unknown", name: null, email: null }),
  writeAudit: vi.fn(async (_a: unknown, entry: unknown) => (audit.rows.push(entry), true)),
}));
vi.mock("@/lib/trust/notify", () => ({ checkContactDrop: vi.fn(async () => false), contactNotifiedKey: (id: string) => `trust:contact-notified:${id}`, STUDENT_TRUST_LOW: "STUDENT_TRUST_LOW" }));

// ── In-memory tables with the PostgREST filters this code uses ──
const tables: Record<string, any[]> = {};
let seq = 0;
const isDate = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v);
function cmp(a: unknown, b: unknown): number {
  if (isDate(a) && isDate(b)) return Date.parse(a as string) - Date.parse(b as string);
  if (typeof a === "number" || typeof b === "number") return Number(a) - Number(b);
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}
function builder(table: string) {
  const filters: ((r: any) => boolean)[] = [];
  let mode: "select" | "insert" | "update" = "select";
  let payload: any = null;
  let single: "maybe" | "one" | null = null;
  const sorts: { c: string; asc: boolean }[] = [];
  let limit: number | null = null;
  const b: any = {
    select: () => b,
    insert: (rows: any) => ((mode = "insert"), (payload = rows), b),
    update: (patch: any) => ((mode = "update"), (payload = patch), b),
    eq: (c: string, v: unknown) => (filters.push((r) => String(r[c]) === String(v)), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.map(String).includes(String(r[c]))), b),
    gte: (c: string, v: unknown) => (filters.push((r) => r[c] != null && cmp(r[c], v) >= 0), b),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
    order: (c: string, o?: { ascending?: boolean }) => (sorts.push({ c, asc: o?.ascending !== false }), b),
    limit: (n: number) => ((limit = n), b),
    maybeSingle: () => ((single = "maybe"), b),
    single: () => ((single = "one"), b),
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
      const t = (tables[table] ??= []);
      let out: any[];
      if (mode === "insert") {
        const rows = (Array.isArray(payload) ? payload : [payload]).map((r: any) => ({ id: r.id ?? `${table}-${++seq}`, ...r }));
        t.push(...rows);
        out = rows;
      } else {
        out = t.filter((r) => filters.every((f) => f(r)));
        if (mode === "update") for (const r of out) Object.assign(r, payload);
      }
      for (const s of [...sorts].reverse()) out = [...out].sort((x, y) => cmp(x[s.c], y[s.c]) * (s.asc ? 1 : -1));
      if (limit != null) out = out.slice(0, limit);
      const copy = out.map((r) => ({ ...r }));
      const data = single ? copy[0] ?? null : copy;
      return Promise.resolve({ data, error: single === "one" && !copy.length ? { message: "no rows" } : null }).then(resolve, reject);
    },
  };
  return b;
}
vi.mock("@/lib/supabaseClient", () => {
  const client = { from: (t: string) => builder(t), rpc: async () => ({ data: null, error: { message: "no rpc" } }) };
  return { supabaseAdmin: client, db: client };
});

import { GET as listGET } from "@/app/api/trust/students/route";
import { GET as detailGET } from "@/app/api/trust/students/[studentId]/route";
import { POST as reviewPOST } from "@/app/api/trust/flags/[flagId]/review/route";
import { GET as settingsGET, PATCH as settingsPATCH } from "@/app/api/transport-admin/trust-settings/route";
import { DEFAULT_TRUST_SETTINGS } from "@/lib/trust/settings";

const NOW = Date.now();
const ago = (days: number, minutes = 0) => new Date(NOW - days * 86_400_000 - minutes * 60_000).toISOString();

function seed() {
  for (const k of Object.keys(tables)) delete tables[k];
  audit.rows.length = 0;
  tables.campuses = [{ id: "c1" }, { id: "c2" }];
  tables.users = [
    { id: "tm1", role: "transport_manager", campus_id: "c1", full_name: "Manager One" },
    { id: "ta1", role: "transport_admin", campus_id: "c1", full_name: "Admin One" },
    { id: "tm2", role: "transport_manager", campus_id: "c2", full_name: "Manager Two" },
    { id: "ta2", role: "transport_admin", campus_id: "c2" },
    { id: "sa", role: "super_admin", campus_id: null },
    { id: "u-a", phone: "+91 98765 43210", photo_url: null, full_name: "Asha" },
    { id: "u-b", phone: "9000000001", photo_url: null, full_name: "Bala" },
    { id: "u-c", phone: null, photo_url: null, full_name: "Chen" },
    { id: "u-z", phone: "9000000009", photo_url: null, full_name: "Zed" },
  ];
  tables.students = [
    { id: "s-a", user_id: "u-a", full_name: "Asha Rao", student_id_code: "CSE001", campus_id: "c1" },
    { id: "s-b", user_id: "u-b", full_name: "Bala K", student_id_code: "CSE002", campus_id: "c1" },
    { id: "s-c", user_id: "u-c", full_name: "Chen L", student_id_code: "CSE003", campus_id: "c1" },
    { id: "s-z", user_id: "u-z", full_name: "Zed Other", student_id_code: "ME009", campus_id: "c2" },
  ];
  tables.buses = [{ id: 7, bus_number: 37, campus_id: "c1" }, { id: 9, bus_number: 12, campus_id: "c2" }];
  // Shared default row only (no campus rows yet).
  tables.transport_settings = [{ id: "ts-default", campus_id: null, gps_radius_m: 150, validation_locks: { rfid: true }, trust_score: null }];
  const flag = (id: string, student: string, campus: string, kind: string, points: number, created: string, extra: any = {}) => ({
    id,
    student_id: student,
    campus_id: campus,
    bus_id: campus === "c1" ? 7 : 9,
    booking_id: null,
    kind,
    points,
    details: {},
    created_at: created,
    review_status: "OPEN",
    reviewed_by: null,
    reviewed_at: null,
    note: null,
    ...extra,
  });
  tables.student_boarding_flags = [
    // Asha: 100 − 25 − 15 − 20 = 40 (contact)
    flag("f-a1", "s-a", "c1", "FACE_SPOOF", 25, ago(1)),
    flag("f-a2", "s-a", "c1", "FAKE_GPS", 15, ago(2)),
    flag("f-a3", "s-a", "c1", "ID_MISMATCH", 20, ago(3)),
    // Bala: 100 − 15 = 85 (good) + an excused one and one outside the 90-day window
    flag("f-b1", "s-b", "c1", "DOOR_CODE_FAR", 15, ago(0, 30), { details: { distanceM: 2100 } }),
    flag("f-b2", "s-b", "c1", "FACE_SPOOF", 25, ago(4), { review_status: "EXCUSED" }),
    flag("f-b3", "s-b", "c1", "FACE_SPOOF", 25, ago(120)),
    // Chen: 100 − 5 − 5 − 15 = 75 (watch)
    flag("f-c1", "s-c", "c1", "RFID_REPEAT_TAP", 5, ago(5), { details: { firstTapAt: ago(5, 2), tapAt: ago(5) } }),
    flag("f-c2", "s-c", "c1", "WRONG_BUS", 5, ago(6)),
    flag("f-c3", "s-c", "c1", "FAKE_GPS", 15, ago(7)),
    // Another campus
    flag("f-z1", "s-z", "c2", "FACE_SPOOF", 25, ago(1)),
  ];
}

const as = (userId: string, role: string) => (session.current = { userId, role, fullName: userId });
const req = (url: string, init?: { method?: string; body?: unknown }) =>
  new NextRequest(`http://localhost${url}`, {
    method: init?.method ?? "GET",
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body), headers: { "content-type": "application/json" } } : {}),
  });
const studentParams = (studentId: string) => ({ params: Promise.resolve({ studentId }) });
const flagParams = (flagId: string) => ({ params: Promise.resolve({ flagId }) });

beforeEach(() => {
  seed();
  session.current = null;
});

describe("GET /api/trust/students", () => {
  it("lists the own campus's students lowest score first, with band and open count", async () => {
    as("tm1", "transport_manager");
    const res = await listGET(req("/api/trust/students"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.settings).toEqual(DEFAULT_TRUST_SETTINGS);
    expect(body.students.map((s: any) => [s.studentId, s.score, s.band])).toEqual([
      ["s-a", 40, "contact"],
      ["s-c", 75, "watch"],
      ["s-b", 85, "good"],
    ]);
    const asha = body.students[0];
    expect(asha).toMatchObject({ fullName: "Asha Rao", studentIdCode: "CSE001", phone: "+91 98765 43210", busNumber: "37", openCount: 3 });
    expect(body.students.some((s: any) => s.studentId === "s-z")).toBe(false);
  });

  it("filters by band and search text", async () => {
    as("ta1", "transport_admin");
    const contact = await (await listGET(req("/api/trust/students?band=contact"))).json();
    expect(contact.students.map((s: any) => s.studentId)).toEqual(["s-a"]);
    const q = await (await listGET(req("/api/trust/students?q=cse002"))).json();
    expect(q.students.map((s: any) => s.studentId)).toEqual(["s-b"]);
    expect((await listGET(req("/api/trust/students?band=nope"))).status).toBe(400);
  });

  it("super admin reads every campus", async () => {
    as("sa", "super_admin");
    const body = await (await listGET(req("/api/trust/students"))).json();
    expect(body.students.map((s: any) => s.studentId).sort()).toEqual(["s-a", "s-b", "s-c", "s-z"]);
  });

  it("refuses students, conductors and people without a campus", async () => {
    for (const role of ["student", "conductor", "driver", "teacher"]) {
      as("u-a", role);
      expect((await listGET(req("/api/trust/students"))).status).toBe(403);
    }
    tables.users.push({ id: "tm-x", role: "transport_manager", campus_id: null });
    as("tm-x", "transport_manager");
    expect((await listGET(req("/api/trust/students"))).status).toBe(403);
  });
});

describe("GET /api/trust/students/[studentId]", () => {
  it("returns the student and the incident history in plain fields", async () => {
    as("tm1", "transport_manager");
    const res = await detailGET(req("/api/trust/students/s-b"), studentParams("s-b"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.student).toMatchObject({ studentId: "s-b", score: 85, band: "good", phone: "9000000001" });
    expect(body.flags.map((f: any) => f.id)).toEqual(["f-b1", "f-b2", "f-b3"]);
    expect(body.flags[0]).toMatchObject({ kind: "DOOR_CODE_FAR", points: 15, busNumber: "37", details: { distanceM: 2100 }, reviewStatus: "OPEN" });
  });

  it("is 404 for a student of another campus", async () => {
    as("tm1", "transport_manager");
    expect((await detailGET(req("/api/trust/students/s-z"), studentParams("s-z"))).status).toBe(404);
    expect((await detailGET(req("/api/trust/students/bad,id"), studentParams("bad,id"))).status).toBe(404);
  });
});

describe("POST /api/trust/flags/[flagId]/review", () => {
  it("Excused gives the points back; Confirmed keeps them; both are audited", async () => {
    as("tm1", "transport_manager");
    const ex = await reviewPOST(req("/api/trust/flags/f-a1/review", { method: "POST", body: { status: "EXCUSED", note: "Wore a mask; checked on call" } }), flagParams("f-a1"));
    expect(ex.status).toBe(200);
    expect(await ex.json()).toEqual({ ok: true, score: 65, band: "watch" });
    const row = tables.student_boarding_flags.find((f) => f.id === "f-a1");
    expect(row).toMatchObject({ review_status: "EXCUSED", reviewed_by: "tm1", note: "Wore a mask; checked on call" });

    const co = await reviewPOST(req("/api/trust/flags/f-a2/review", { method: "POST", body: { status: "CONFIRMED", note: "Admitted" } }), flagParams("f-a2"));
    expect(await co.json()).toEqual({ ok: true, score: 65, band: "watch" });
    expect(audit.rows.map((a) => a.action)).toEqual(["TRUST_FLAG_REVIEWED", "TRUST_FLAG_REVIEWED"]);

    const list = await (await listGET(req("/api/trust/students"))).json();
    expect(list.students.map((s: any) => [s.studentId, s.score])).toEqual([
      ["s-a", 65],
      ["s-c", 75],
      ["s-b", 85],
    ]);
  });

  it("validates the body", async () => {
    as("tm1", "transport_manager");
    for (const body of [{ status: "CHECKED", note: "x" }, { status: "EXCUSED", note: "" }, { status: "EXCUSED", note: "   " }, { status: "EXCUSED", note: "x".repeat(501) }, { status: "EXCUSED" }]) {
      expect((await reviewPOST(req("/api/trust/flags/f-a1/review", { method: "POST", body }), flagParams("f-a1"))).status).toBe(400);
    }
    expect((await reviewPOST(req("/api/trust/flags/f-a1/review", { method: "POST", body: { status: "EXCUSED", note: "x".repeat(500) } }), flagParams("f-a1"))).status).toBe(200);
  });

  it("refuses another campus, super admin and crew", async () => {
    as("tm1", "transport_manager");
    expect((await reviewPOST(req("/api/trust/flags/f-z1/review", { method: "POST", body: { status: "EXCUSED", note: "x" } }), flagParams("f-z1"))).status).toBe(404);
    expect((await reviewPOST(req("/api/trust/flags/nope/review", { method: "POST", body: { status: "EXCUSED", note: "x" } }), flagParams("nope"))).status).toBe(404);
    for (const role of ["super_admin", "conductor", "student"]) {
      as(role === "super_admin" ? "sa" : "u-a", role);
      expect((await reviewPOST(req("/api/trust/flags/f-a1/review", { method: "POST", body: { status: "EXCUSED", note: "x" } }), flagParams("f-a1"))).status).toBe(403);
    }
    expect(tables.student_boarding_flags.find((f) => f.id === "f-z1")?.review_status).toBe("OPEN");
  });
});

describe("GET/PATCH /api/transport-admin/trust-settings", () => {
  const next = { windowDays: 30, watchBelow: 70, contactBelow: 40, points: { RFID_REPEAT_TAP: 10, WRONG_BUS: 5, FAKE_GPS: 20, DOOR_CODE_FAR: 15, ID_MISMATCH: 20, FACE_SPOOF: 30 } };

  it("manager and admin read the defaults", async () => {
    for (const [id, role] of [["tm1", "transport_manager"], ["ta1", "transport_admin"]]) {
      as(id, role);
      const res = await settingsGET(req("/api/transport-admin/trust-settings"));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(DEFAULT_TRUST_SETTINGS);
    }
    as("sa", "super_admin");
    expect((await settingsGET(req("/api/transport-admin/trust-settings"))).status).toBe(403);
  });

  it("PATCH is transport admin only; creates the campus row from the shared default", async () => {
    as("tm1", "transport_manager");
    expect((await settingsPATCH(req("/api/transport-admin/trust-settings", { method: "PATCH", body: next }))).status).toBe(403);
    expect(tables.transport_settings).toHaveLength(1);

    as("ta1", "transport_admin");
    const res = await settingsPATCH(req("/api/transport-admin/trust-settings", { method: "PATCH", body: next }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(next);
    const own = tables.transport_settings.find((r) => r.campus_id === "c1");
    expect(own).toMatchObject({ trust_score: next, gps_radius_m: 150, validation_locks: { rfid: true }, updated_by: "ta1" });
    expect(own.id).not.toBe("ts-default");
    expect(tables.transport_settings.find((r) => r.id === "ts-default")?.trust_score).toBeNull();
    expect(audit.rows.at(-1)).toMatchObject({ action: "UPDATE_TRUST_SETTINGS", newValue: next });

    // Second save updates the same row; the manager of that campus reads it; the other campus keeps the defaults.
    const again = { ...next, windowDays: 60 };
    expect((await settingsPATCH(req("/api/transport-admin/trust-settings", { method: "PATCH", body: again }))).status).toBe(200);
    expect(tables.transport_settings).toHaveLength(2);
    as("tm1", "transport_manager");
    expect(await (await settingsGET(req("/api/transport-admin/trust-settings"))).json()).toEqual(again);
    as("tm2", "transport_manager");
    expect(await (await settingsGET(req("/api/transport-admin/trust-settings"))).json()).toEqual(DEFAULT_TRUST_SETTINGS);
  });

  it("PATCH enforces the limits", async () => {
    as("ta1", "transport_admin");
    const bad = [
      { ...next, windowDays: 6 },
      { ...next, windowDays: 366 },
      { ...next, windowDays: 30.5 },
      { ...next, watchBelow: 101 },
      { ...next, contactBelow: 0 },
      { ...next, contactBelow: 70 },
      { ...next, points: { ...next.points, FAKE_GPS: 101 } },
      { ...next, points: { ...next.points, FAKE_GPS: -1 } },
      { ...next, points: { RFID_REPEAT_TAP: 10 } },
      { ...next, extra: true },
      null,
    ];
    for (const body of bad) {
      expect((await settingsPATCH(req("/api/transport-admin/trust-settings", { method: "PATCH", body }))).status).toBe(400);
    }
    expect((await settingsPATCH(req("/api/transport-admin/trust-settings", { method: "PATCH", body: { ...next, windowDays: 7, watchBelow: 100, contactBelow: 99 } }))).status).toBe(200);
  });
});

describe("students never see the trust score", () => {
  /**
   * Static check over the code (comments stripped) of every student route: nothing named score, no "trust…" response
   * key, no read of the incidents table, and no trust module other than flags.ts (door scans may write an incident
   * with addFlag; that is write-only and returns nothing about the score).
   */
  const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  // assignment_score (seat engine, unrelated) is allowed; score, studentScore, campusScores, trustScore are not.
  const FORBIDDEN = [/(?<![a-z]_)scores?\b/i, /\bbandOf\b/, /\btrust\w*["']?\s*:/i, /student_boarding_flags/, /@\/lib\/trust\/(?!flags["'])/];
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(name) ? [p] : [];
    });
  }
  it("src/app/api/students/** returns no score or trust fields", () => {
    const root = join(process.cwd(), "src/app/api/students");
    const list = files(root);
    expect(list.length).toBeGreaterThan(0);
    const offenders = list.flatMap((f) => {
      const code = stripComments(readFileSync(f, "utf8"));
      return FORBIDDEN.filter((re) => re.test(code)).map((re) => `${f.slice(root.length)} ${re}`);
    });
    expect(offenders).toEqual([]);
  });
  it("the check catches a score in a student route", () => {
    const sample = stripComments(`// docs/STUDENT_TRUST.md\nimport { studentScore } from "@/lib/trust/score";\nreturn json({ trustScore: 1 });`);
    expect(FORBIDDEN.filter((re) => re.test(sample)).length).toBeGreaterThanOrEqual(2);
    expect(FORBIDDEN.some((re) => re.test(stripComments(`// trust score docs\nimport { addFlag } from "@/lib/trust/flags";`)))).toBe(false);
  });
});

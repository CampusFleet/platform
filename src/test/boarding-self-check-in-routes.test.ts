import { createHmac } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
/**
 * Student self check-in routes and the live check-in QR routes (docs/BOARDING_LAYERS.md "API contract"):
 * gps-check-in, board-self-service, boarding-options, rolling-token, campus-token, campus-check-ins.
 * Rolling codes are real (rolling-codes.ts with the vitest keys); the booking lookups and writes are mocked.
 */
const session = { current: null as null | { userId: string; role: string } };
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn(async () => session.current) }));

// ── Fake Redis (NX set for replay and rate limit) ──
const redisKeys = new Map<string, string>();
vi.mock("@/lib/redis", () => ({
  redis: {
    set: vi.fn(async (k: string, v: string, o?: { nx?: boolean }) => {
      if (o?.nx && redisKeys.has(k)) return null;
      redisKeys.set(k, v);
      return "OK";
    }),
  },
  cacheGet: vi.fn(async () => null),
  cacheSet: vi.fn(async () => true),
  cacheDel: vi.fn(async () => true),
  getOrFetchWithCache: vi.fn(async (o: any) => o.fetchFn()),
}));

// ── Fake database: eq / in / gte filters over in-memory tables ──
const tables: Record<string, any[]> = {};
function builder(table: string) {
  const filters: ((r: any) => boolean)[] = [];
  let single = false;
  let sortBy: { c: string; asc: boolean } | null = null;
  const rows = () => (tables[table] || []).filter((r) => filters.every((f) => f(r)));
  const b: any = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => String(r[c]) === String(v)), b),
    neq: (c: string, v: unknown) => (filters.push((r) => String(r[c]) !== String(v)), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.map(String).includes(String(r[c]))), b),
    gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b),
    order: (c: string, o?: { ascending?: boolean }) => ((sortBy = { c, asc: o?.ascending !== false }), b),
    limit: () => b,
    maybeSingle: () => ((single = true), b),
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
      let out = rows();
      if (sortBy) {
        const { c, asc } = sortBy;
        out = [...out].sort((x, y) => (String(x[c]) < String(y[c]) ? -1 : 1) * (asc ? 1 : -1));
      }
      return Promise.resolve({ data: single ? out[0] ?? null : out, error: null }).then(resolve, reject);
    },
  };
  return b;
}
vi.mock("@/lib/supabaseClient", () => ({ supabaseAdmin: { from: (t: string) => builder(t) }, db: { from: (t: string) => builder(t) } }));

// ── Booking lookups and the write (wave-1 helpers); gpsCheckInDecision stays real ──
const ride = {
  bookingId: "bk1",
  status: "ALLOCATED",
  busId: 7,
  busNumber: "37",
  shiftId: "s1",
  shiftName: "Morning Pick-Up",
  seatNumber: "14" as string | null,
  tripId: "trip-secret-1",
  departs: "07:45 AM",
};
const checkIn = {
  findRideNow: vi.fn(async (): Promise<any> => ({ ...ride })),
  findNextRideToday: vi.fn(async (): Promise<any> => ({ ...ride })),
  markBoardedOnce: vi.fn(async (i: any) => ({ alreadyBoarded: i.ride.status === "BOARDED", busNumber: i.ride.busNumber, seatNumber: i.ride.seatNumber, shiftName: i.ride.shiftName })),
};
vi.mock("@/lib/boarding/check-in", async (orig) => ({
  ...((await orig()) as object),
  findRideNow: (...a: any[]) => (checkIn.findRideNow as any)(...a),
  findNextRideToday: (...a: any[]) => (checkIn.findNextRideToday as any)(...a),
  markBoardedOnce: (...a: any[]) => (checkIn.markBoardedOnce as any)(...a),
}));
const busPosition = { now: vi.fn(async (): Promise<any> => ({ latitude: 26.85, longitude: 80.95, ageSec: 5, at: null, source: "redis" })) };
vi.mock("@/lib/telematics/bus-position", () => ({ BUS_FIX_MAX_AGE_SEC: 120, busPositionNow: (...a: any[]) => (busPosition.now as any)(...a) }));
const policy = {
  on: { gps: true, faceId: true, rfid: false, dynamicQr: true } as Record<string, boolean>,
  radius: 100,
  faceIdBuses: new Set<number>([7]),
  /** Door display bus list (empty = every bus). */
  doorBuses: new Set<number>(),
  /** Buses with an installed RFID reader. */
  readerBuses: new Set<number>([7]),
  faceIdRequired: false,
};
const isFaceIdOnForBus = vi.fn(async (busId: unknown) => policy.faceIdBuses.has(Number(busId)));
vi.mock("@/lib/attendance/server-policy", () => ({
  isBoardingMethodOn: vi.fn(async (m: string) => policy.on[m]),
  gpsCheckInRadiusM: vi.fn(async () => policy.radius),
  isFaceIdOnForBus: (b: unknown) => isFaceIdOnForBus(b),
  // RFID on the student's bus: these tests switch RFID on or off for the whole campus.
  isRfidOnForBus: vi.fn(async () => policy.on.rfid),
  isDoorDisplayOnForBus: vi.fn(async (b: unknown) => policy.on.dynamicQr && (policy.doorBuses.size === 0 || policy.doorBuses.has(Number(b)))),
  // Live = installed AND on (docs/DEVICE_SETUP_SPLIT.md): readers installed on policy.readerBuses, displays on door.fitted.
  isRfidLiveForBus: vi.fn(async (b: unknown) => policy.on.rfid && policy.readerBuses.has(Number(b))),
  isDoorDisplayLiveForBus: vi.fn(
    async (b: unknown) => policy.on.dynamicQr && (policy.doorBuses.size === 0 || policy.doorBuses.has(Number(b))) && door.fitted.has(Number(b))
  ),
  isFaceIdRequiredAtOnboarding: vi.fn(async () => policy.faceIdRequired),
}));
const trustFlags: any[] = [];
const trust = { fail: false };
vi.mock("@/lib/trust/flags", () => ({
  addFlag: vi.fn(async (input: any) => {
    trustFlags.push(input);
    if (trust.fail) throw new Error("db down");
    return { id: "f1", created: true };
  }),
}));
const campus = { ofStudent: "c1" as string | null };
vi.mock("@/lib/settings/campus-of", () => ({ campusOfStudent: vi.fn(async () => campus.ofStudent) }));
const crew = { buses: new Set<number>() };
vi.mock("@/lib/gate/ingest", () => ({ crewsBusToday: vi.fn(async (_u: string, b: number) => crew.buses.has(b)) }));
const scope = { managerBuses: new Set<number>([7]), actorCampus: { id: "c1", name: "Main Campus" } as { id: string; name: string } | null };
vi.mock("@/lib/security/campus-scope", () => ({
  busOutsideScope: vi.fn(async (_s: unknown, b: number) => (scope.managerBuses.has(b) ? null : Response.json({ success: false }, { status: 404 }))),
  getActorCampus: vi.fn(async () => scope.actorCampus),
}));

// Bus 7 has an active door display with this key (the real matcher is tested in bus-display-verify.test.ts).
const DOOR_KEY_HEX = "0123456789abcdef0123456789abcdef";
const doorTok = (busId: string, block: number) =>
  createHmac("sha256", DOOR_KEY_HEX).update(`CFLEET:${busId}:${block}`).digest().subarray(0, 8).toString("hex").toUpperCase();
const door = { fitted: new Set<number>([7]) };
vi.mock("@/lib/bus-display/verify", () => ({
  matchDisplayCode: async (busId: string, block: number, token: string) =>
    door.fitted.has(Number(busId)) && doorTok(busId, block) === token
      ? { kind: "valid", busId, block, display: { id: "d7", keyVersion: 1, offsetMs: 0, anchorOffsetMs: 0, anchorAtMs: null } }
      : { kind: "none" },
  recordDisplayScan: vi.fn(),
  hasActiveDisplay: async (busId: number | string) => door.fitted.has(Number(busId)),
}));
/** What bus `busId`'s door display shows now. */
const doorCode = (busId: number) => {
  const block = Math.floor(Date.now() / 2000);
  return { qrPayloadString: `cf://b/${busId}?t=${block}&k=${doorTok(String(busId), block)}` };
};
import { mintCode, verifyCode } from "@/lib/boarding/rolling-codes";

const post = (path: string, body: unknown) =>
  new Request(`http://x${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) as any;
const get = (path: string) => new Request(`http://x${path}`) as any;
const STUDENT = { userId: "u-stu", role: "student" };
// About 30 m from the bus fix above.
const NEAR = { latitude: 26.85027, longitude: 80.95, accuracyM: 20, source: "web" as const };

beforeEach(() => {
  redisKeys.clear();
  trustFlags.length = 0;
  trust.fail = false;
  session.current = STUDENT;
  tables.students = [{ id: "st1", user_id: "u-stu", transport_access_suspended: false, full_name: "Asha Rao", student_id_code: "CS101", campus_id: "c1" }];
  tables.buses = [
    { id: 7, bus_number: "37" },
    { id: 44, bus_number: "44" },
  ];
  tables.campuses = [{ id: "c1", name: "Main Campus" }];
  tables.attendance_records = [];
  tables.bus_reservations = [];
  checkIn.findRideNow.mockImplementation(async () => ({ ...ride }));
  checkIn.findNextRideToday.mockImplementation(async () => ({ ...ride }));
  checkIn.markBoardedOnce.mockClear();
  busPosition.now.mockImplementation(async () => ({ latitude: 26.85, longitude: 80.95, ageSec: 5, at: null, source: "redis" }));
  policy.on = { gps: true, faceId: true, rfid: false, dynamicQr: true };
  policy.doorBuses = new Set();
  policy.readerBuses = new Set([7]);
  door.fitted = new Set([7]);
  policy.radius = 100;
  policy.faceIdBuses = new Set([7]);
  isFaceIdOnForBus.mockClear();
  campus.ofStudent = "c1";
  crew.buses = new Set();
  scope.managerBuses = new Set([7]);
  scope.actorCampus = { id: "c1", name: "Main Campus" };
});

// ─────────────────────────────────────────────────────────────────────────────
describe("POST /api/students/gps-check-in", () => {
  const call = async (body: unknown) => {
    const { POST } = await import("@/app/api/students/gps-check-in/route");
    const res = await POST(post("/api/students/gps-check-in", body));
    return { status: res.status, body: await res.json() };
  };

  it("needs a student session", async () => {
    session.current = null;
    expect((await call(NEAR)).status).toBe(401);
    session.current = { userId: "u-t", role: "teacher" };
    expect((await call(NEAR)).status).toBe(403);
  });

  it("rejects a bad body", async () => {
    expect((await call({ latitude: "x", source: "web" })).status).toBe(400);
    expect((await call({ ...NEAR, source: "sms" })).status).toBe(400);
  });

  it("marks the student on their own bus and returns bus + seat, never trip ids", async () => {
    const r = await call(NEAR);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ success: true, busNumber: "37", seatNumber: "14", shiftName: "Morning Pick-Up", alreadyBoarded: false });
    expect(r.body.distanceM).toBeGreaterThan(20);
    expect(r.body.distanceM).toBeLessThan(40);
    expect(JSON.stringify(r.body)).not.toMatch(/trip/i);
    const input = checkIn.markBoardedOnce.mock.calls[0][0];
    expect(input).toMatchObject({ kind: "gps", studentId: "st1", userId: "u-stu", latitude: NEAR.latitude, longitude: NEAR.longitude });
    expect(input.distanceM).toBe(r.body.distanceM);
  });

  it("already boarded: alreadyBoarded true and nothing written", async () => {
    checkIn.findRideNow.mockImplementation(async () => ({ ...ride, status: "BOARDED" }));
    const r = await call(NEAR);
    expect(r.body).toMatchObject({ success: true, alreadyBoarded: true, busNumber: "37" });
    expect(checkIn.markBoardedOnce).not.toHaveBeenCalled();
  });

  it.each([
    ["SUSPENDED", 403, () => (tables.students[0].transport_access_suspended = true), NEAR, "suspended"],
    ["METHOD_DISABLED", 403, () => (policy.on.gps = false), NEAR, "GPS check-in is switched off on your campus."],
    ["LOCATION_NEEDED", 400, () => {}, { source: "web" }, "Allow location so we can check you are at your bus."],
    ["NO_RIDE", 404, () => checkIn.findRideNow.mockImplementation(async () => null), NEAR, "No bus booked for you right now."],
    ["BUS_GPS_OFFLINE", 409, () => busPosition.now.mockImplementation(async () => null), NEAR, "Bus 37's GPS is not live right now. Scan the conductor's QR instead."],
    [
      "BUS_GPS_OFFLINE",
      409,
      () => busPosition.now.mockImplementation(async () => ({ latitude: 26.85, longitude: 80.95, ageSec: 600, at: null, source: "recorder" })),
      NEAR,
      "Bus 37's GPS",
    ],
    ["LOW_ACCURACY", 422, () => {}, { ...NEAR, accuracyM: 400 }, "Your location is not accurate enough."],
    ["MOCK_LOCATION", 403, () => {}, { ...NEAR, mocked: true }, "Turn off any fake location app, then try again."],
  ])("%s → %i", async (code, status, setup, body, text) => {
    setup();
    const r = await call(body);
    expect(r.status).toBe(status);
    expect(r.body).toMatchObject({ success: false, code });
    expect(r.body.message).toContain(text);
    expect(checkIn.markBoardedOnce).not.toHaveBeenCalled();
    // Only a mocked location is a trust incident (FAKE_GPS).
    expect(trustFlags.map((f) => f.kind)).toEqual(code === "MOCK_LOCATION" ? ["FAKE_GPS"] : []);
  });

  it("TOO_FAR names the distance and the bus", async () => {
    const r = await call({ ...NEAR, latitude: 26.854 }); // ~445 m north
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("TOO_FAR");
    expect(r.body.distanceM).toBeGreaterThan(400);
    expect(r.body.message).toBe(`You're ${r.body.distanceM} m from Bus 37. Go to your bus and try again.`);
  });

  it("WAIT: one try per 10 s", async () => {
    busPosition.now.mockImplementation(async () => null);
    expect((await call(NEAR)).body.code).toBe("BUS_GPS_OFFLINE");
    const r = await call(NEAR);
    expect(r.status).toBe(429);
    expect(r.body).toMatchObject({ code: "WAIT", message: "Wait a few seconds before trying again." });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe("POST /api/students/board-self-service", () => {
  const call = async (body: unknown) => {
    const { POST } = await import("@/app/api/students/board-self-service/route");
    const res = await POST(post("/api/students/board-self-service", body));
    return { status: res.status, body: await res.json() };
  };

  it("conductor's QR of the student's own bus → crew check-in", async () => {
    const r = await call({ code: mintCode("crew", 7).qrPayloadString, latitude: 26.8, longitude: 80.9 });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ success: true, busNumber: "37", seatNumber: "14", shiftName: "Morning Pick-Up", alreadyBoarded: false, method: "crew" });
    expect(checkIn.markBoardedOnce.mock.calls[0][0]).toMatchObject({ kind: "crew", studentId: "st1", latitude: 26.8, longitude: 80.9 });
  });

  it("ESP32 door display (dynamicQr on), at the bus → door check-in", async () => {
    const r = await call({ code: doorCode(7).qrPayloadString, latitude: NEAR.latitude, longitude: NEAR.longitude, accuracyM: 20 });
    expect(r.body).toMatchObject({ success: true, method: "door" });
    expect(checkIn.markBoardedOnce.mock.calls[0][0].kind).toBe("door");
    expect(trustFlags).toHaveLength(0);
  });
  it("door scan without a location → LOCATION_NEEDED", async () => {
    const r = await call({ code: doorCode(7).qrPayloadString });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ success: false, code: "LOCATION_NEEDED" });
    expect(checkIn.markBoardedOnce).not.toHaveBeenCalled();
  });
  it("door scan away from the bus → DOOR_TOO_FAR + one DOOR_CODE_FAR incident", async () => {
    const r = await call({ code: doorCode(7).qrPayloadString, latitude: 26.854, longitude: 80.95, accuracyM: 20 }); // ~445 m
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ success: false, code: "DOOR_TOO_FAR", message: "You are not at Bus 37. Scan the door screen when you are at the bus." });
    expect(r.body.distanceM).toBeGreaterThan(400);
    expect(checkIn.markBoardedOnce).not.toHaveBeenCalled();
    expect(trustFlags).toEqual([expect.objectContaining({ studentId: "st1", kind: "DOOR_CODE_FAR", busId: 7, bookingId: "bk1", details: expect.objectContaining({ distanceM: r.body.distanceM }) })]);
  });
  it("door scan with a mocked location → MOCK_LOCATION + one FAKE_GPS incident", async () => {
    const r = await call({ code: doorCode(7).qrPayloadString, latitude: NEAR.latitude, longitude: NEAR.longitude, accuracyM: 20, mocked: true });
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ success: false, code: "MOCK_LOCATION" });
    expect(checkIn.markBoardedOnce).not.toHaveBeenCalled();
    expect(trustFlags).toEqual([expect.objectContaining({ studentId: "st1", kind: "FAKE_GPS", bookingId: "bk1" })]);
  });
  it("door scan with no live bus position → accepted without the distance check", async () => {
    busPosition.now.mockImplementation(async () => null);
    const r = await call({ code: doorCode(7).qrPayloadString, latitude: 26.9, longitude: 81.2 });
    expect(r.body).toMatchObject({ success: true, method: "door" });
    expect(trustFlags).toHaveLength(0);
  });
  it("a failing incident write does not change the door refusal", async () => {
    trust.fail = true;
    const r = await call({ code: doorCode(7).qrPayloadString, latitude: 26.854, longitude: 80.95 });
    expect(r.body).toMatchObject({ success: false, code: "DOOR_TOO_FAR" });
    expect(trustFlags).toHaveLength(1);
  });

  it("campus QR of the student's campus → campus check-in on their own bus, with the campus name", async () => {
    const r = await call({ code: mintCode("campus", "c1").qrPayloadString });
    expect(r.body).toMatchObject({ success: true, method: "campus", busNumber: "37" });
    expect(checkIn.markBoardedOnce.mock.calls[0][0]).toMatchObject({ kind: "campus", campusName: "Main Campus" });
  });

  it("still accepts the legacy { busId, rollingPayload } body", async () => {
    const r = await call({ busId: 7, rollingPayload: mintCode("crew", 7).qrPayloadString });
    expect(r.body).toMatchObject({ success: true, method: "crew" });
  });

  it("WRONG_BUS names both buses", async () => {
    const r = await call({ code: mintCode("crew", 44).qrPayloadString });
    expect(r.status).toBe(403);
    expect(r.body).toEqual({ success: false, code: "WRONG_BUS", message: "This QR is for Bus 44. You're booked on Bus 37." });
    expect(checkIn.markBoardedOnce).not.toHaveBeenCalled();
  });

  it("WRONG_CAMPUS for another campus's QR", async () => {
    const r = await call({ code: mintCode("campus", "c2").qrPayloadString });
    expect(r.body).toMatchObject({ success: false, code: "WRONG_CAMPUS", message: "This QR is for another campus." });
  });

  it("ESP32_OFF for a bus outside the door display list (other listed buses still work)", async () => {
    policy.doorBuses = new Set([44]);
    const r = await call({ code: doorCode(7).qrPayloadString });
    expect(r.body).toMatchObject({ code: "ESP32_OFF" });
    expect((await call({ code: mintCode("crew", 7).qrPayloadString })).body.success).toBe(true);
  });
  it("ESP32_OFF when the door display is switched off (conductor QR still works)", async () => {
    policy.on.dynamicQr = false;
    const r = await call({ code: doorCode(7).qrPayloadString });
    expect(r.body).toMatchObject({ code: "ESP32_OFF", message: "The bus door screen is switched off on your campus. Scan the conductor's QR." });
    expect((await call({ code: mintCode("crew", 7).qrPayloadString })).body.success).toBe(true);
  });

  it("REPLAY: the same code twice", async () => {
    const code = mintCode("crew", 7).qrPayloadString;
    expect((await call({ code })).body.success).toBe(true);
    const r = await call({ code });
    expect(r.body).toMatchObject({ code: "REPLAY", message: "You already used this code. Wait for the next one." });
  });

  it("NO_RIDE: no booking for the shift now (no walk-on booking)", async () => {
    checkIn.findRideNow.mockImplementation(async () => null);
    for (const code of [mintCode("crew", 7).qrPayloadString, mintCode("campus", "c1").qrPayloadString]) {
      expect((await call({ code })).body).toMatchObject({ code: "NO_RIDE", message: "No bus booked for you right now." });
    }
    expect(checkIn.markBoardedOnce).not.toHaveBeenCalled();
  });

  it.each(['{"type":"BUS_QR","busId":7}', '{"type":"SEAT_QR","busId":7,"seatId":3}', "37", "https://campusfleet.app/portal?busId=7"])(
    "RETIRED_CODE for a static code %s",
    async (code) => {
      const r = await call({ code });
      expect(r.status).toBe(410);
      expect(r.body).toMatchObject({ code: "RETIRED_CODE", message: "Door posters and seat stickers are retired. Scan the conductor's live QR." });
    }
  );

  it("EXPIRED and INVALID_CODE", async () => {
    const old = mintCode("crew", 7, Date.now() - 60_000).qrPayloadString;
    expect((await call({ code: old })).body.code).toBe("EXPIRED");
    expect((await call({ code: "hello" })).body.code).toBe("INVALID_CODE");
  });

  it("SUSPENDED", async () => {
    tables.students[0].transport_access_suspended = true;
    expect((await call({ code: mintCode("crew", 7).qrPayloadString })).body.code).toBe("SUSPENDED");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe("GET /api/boarding/rolling-token", () => {
  const call = async (busId = "7") => {
    const { GET } = await import("@/app/api/boarding/rolling-token/route");
    const res = await GET(get(`/api/boarding/rolling-token?busId=${busId}`));
    return { status: res.status, body: await res.json() };
  };

  it("the conductor crewing the bus today gets a conductor code that students redeem as crew", async () => {
    session.current = { userId: "u-con", role: "conductor" };
    crew.buses = new Set([7]);
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.body.payload).toMatchObject({ busNumber: "37", stepSeconds: 2 });
    expect(r.body.payload.qrPayloadString).toMatch(/^cf:\/\/b\/7\?t=\d+&k=[0-9A-F]{16}&s=c$/);
    expect(r.body.remainingInStepSec).toBeGreaterThan(0);
    expect(await verifyCode(r.body.payload.qrPayloadString, "st1")).toMatchObject({ ok: true, kind: "crew", busId: "7" });
  });

  it("is not gated by the ESP32 switch", async () => {
    policy.on.dynamicQr = false;
    session.current = { userId: "u-con", role: "driver" };
    crew.buses = new Set([7]);
    expect((await call()).status).toBe(200);
  });

  it("refuses crew of another bus with a clear message", async () => {
    session.current = { userId: "u-con", role: "conductor" };
    crew.buses = new Set([44]);
    const r = await call();
    expect(r.status).toBe(403);
    expect(r.body.message).toBe("You are not the conductor or driver of Bus 37 today, so you can't show its check-in QR.");
  });

  it("transport manager: buses of their campus only", async () => {
    session.current = { userId: "u-tm", role: "transport_manager" };
    expect((await call("7")).status).toBe(200);
    const r = await call("44");
    expect(r.status).toBe(403);
    expect(r.body.message).toMatch(/not on your campus/);
  });

  it("students, transport admins and bad ids are refused", async () => {
    session.current = STUDENT;
    expect((await call()).status).toBe(403);
    session.current = { userId: "u-ta", role: "transport_admin" };
    expect((await call()).status).toBe(403);
    session.current = { userId: "u-con", role: "conductor" };
    expect((await call("7;drop")).status).toBe(400);
    expect((await call("999")).status).toBe(404);
  });
});

describe("GET /api/boarding/campus-token", () => {
  const call = async () => {
    const { GET } = await import("@/app/api/boarding/campus-token/route");
    const res = await GET(get("/api/boarding/campus-token"));
    return { status: res.status, body: await res.json() };
  };

  it("mints the manager's own campus code", async () => {
    session.current = { userId: "u-tm", role: "transport_manager" };
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ campusId: "c1", campusName: "Main Campus" });
    expect(r.body.payload.qrPayloadString).toMatch(/^cf:\/\/c\/c1\?t=\d+&k=[0-9A-F]{16}$/);
    expect(await verifyCode(r.body.payload.qrPayloadString, "st1")).toMatchObject({ ok: true, kind: "campus", campusId: "c1" });
  });

  it("403 without a campus or for other roles", async () => {
    session.current = { userId: "u-tm", role: "transport_manager" };
    scope.actorCampus = null;
    expect((await call()).status).toBe(403);
    session.current = { userId: "u-con", role: "conductor" };
    expect((await call()).status).toBe(403);
  });
});

describe("GET /api/transport-manager/campus-check-ins", () => {
  const call = async () => {
    const { GET } = await import("@/app/api/transport-manager/campus-check-ins/route");
    const res = await GET(get("/api/transport-manager/campus-check-ins"));
    return { status: res.status, body: await res.json() };
  };

  it("lists today's campus-QR check-ins of the manager's campus only, newest first, without trip ids", async () => {
    session.current = { userId: "u-tm", role: "transport_manager" };
    const today = new Date().toISOString();
    const earlier = new Date(Date.now() - 60_000).toISOString();
    tables.students.push({ id: "st2", full_name: "Ravi K", student_id_code: "CS102", campus_id: "c1" }, { id: "st3", full_name: "Other", student_id_code: "X1", campus_id: "c2" });
    tables.attendance_records = [
      { student_id: "st1", bus_id: 7, reservation_id: "bk1", trip_id: "trip-secret-1", timestamp: earlier, method: "CAMPUS_ROLLING_QR" },
      { student_id: "st2", bus_id: 44, reservation_id: "bk2", trip_id: "trip-secret-2", timestamp: today, method: "CAMPUS_ROLLING_QR" },
      { student_id: "st3", bus_id: 7, reservation_id: "bk3", trip_id: "trip-secret-3", timestamp: today, method: "CAMPUS_ROLLING_QR" },
      { student_id: "st1", bus_id: 7, reservation_id: "bk1", trip_id: "trip-secret-1", timestamp: today, method: "GPS_PROXIMITY" },
    ];
    tables.bus_reservations = [
      { id: "bk1", chosen_seat: "14" },
      { id: "bk2", chosen_seat: null },
    ];
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual([
      { name: "Ravi K", studentIdCode: "CS102", busNumber: "44", seatNumber: null, at: today },
      { name: "Asha Rao", studentIdCode: "CS101", busNumber: "37", seatNumber: "14", at: earlier },
    ]);
    expect(JSON.stringify(r.body)).not.toMatch(/trip/i);
  });

  it("403 for a manager without a campus", async () => {
    session.current = { userId: "u-tm", role: "transport_manager" };
    scope.actorCampus = null;
    expect((await call()).status).toBe(403);
  });
});

describe("GET /api/students/boarding-options", () => {
  const call = async () => {
    const { GET } = await import("@/app/api/students/boarding-options/route");
    const res = await GET(get("/api/students/boarding-options"));
    return { status: res.status, body: await res.json() };
  };

  it("bus of the shift now/next and the methods for it, never trip ids", async () => {
    const r = await call();
    expect(r.body).toEqual({
      success: true,
      bus: { busNumber: "37", shiftName: "Morning Pick-Up", seatNumber: "14", departs: "07:45 AM" },
      methods: { gps: true, gpsRadiusM: 100, faceIdOnMyBus: true, rfid: false, esp32: true },
      faceIdRequiredAtOnboarding: false,
    });
    expect(isFaceIdOnForBus).toHaveBeenCalledWith(7);
  });

  it("Face ID pilot that does not cover the student's bus → faceIdOnMyBus false", async () => {
    checkIn.findNextRideToday.mockImplementation(async () => ({ ...ride, busId: 44, busNumber: "44" }));
    expect((await call()).body.methods.faceIdOnMyBus).toBe(false);
  });

  it("no bus today → bus null, faceIdOnMyBus false", async () => {
    checkIn.findNextRideToday.mockImplementation(async () => null);
    const r = await call();
    expect(r.body.bus).toBeNull();
    expect(r.body.methods.faceIdOnMyBus).toBe(false);
    expect(isFaceIdOnForBus).not.toHaveBeenCalled();
  });

  it("RFID shown only when live on the ride bus (installed and on)", async () => {
    policy.on.rfid = true;
    expect((await call()).body.methods.rfid).toBe(true);
    policy.readerBuses = new Set();
    expect((await call()).body.methods.rfid).toBe(false);
    policy.readerBuses = new Set([7]);
    policy.on.rfid = false;
    expect((await call()).body.methods.rfid).toBe(false);
  });
  it("no ride today → RFID and door screen hidden even when on", async () => {
    policy.on.rfid = true;
    checkIn.findNextRideToday.mockImplementation(async () => null);
    const r = await call();
    expect(r.body.methods.rfid).toBe(false);
    expect(r.body.methods.esp32).toBe(false);
  });
  it("door screen hidden on a bus without an installed display", async () => {
    door.fitted = new Set();
    expect((await call()).body.methods.esp32).toBe(false);
  });
  it("students only", async () => {
    session.current = { userId: "u-con", role: "conductor" };
    expect((await call()).status).toBe(403);
  });
});

import { supabaseAdmin } from "@/lib/supabaseClient";
import { redis } from "@/lib/redis";
import { getTodayIST } from "@/lib/time-manager";
import { findNextRideToday, findRideNow, gpsCheckInDecision, markBoardedOnce, type CheckInKind, type RideNow } from "@/lib/boarding/check-in";
import { parseScannedCode, verifyCode } from "@/lib/boarding/rolling-codes";
import { busPositionNow } from "@/lib/telematics/bus-position";
import { gpsCheckInRadiusM, isBoardingMethodOn, isDoorDisplayLiveForBus, isDoorDisplayOnForBus, isFaceIdOnForBus, isFaceIdRequiredAtOnboarding, isRfidLiveForBus } from "@/lib/attendance/server-policy";
import { campusOfStudent } from "@/lib/settings/campus-of";
import { checkInMessage, type CheckInErrorCode, type CheckInMessageContext } from "@/lib/boarding/check-in-copy";
import { addFlag } from "@/lib/trust/flags";
/**
 * Student self check-in services (server-only; spec docs/BOARDING_LAYERS.md "API contract"). Routes stay thin:
 * session → zod → one of these → response. Nothing returned here carries trip ids.
 *   - gpsCheckIn: POST /api/students/gps-check-in
 *   - codeCheckIn: POST /api/students/board-self-service (conductor, campus and ESP32 door codes)
 *   - boardingOptions: GET /api/students/boarding-options
 *   - campusCheckInsToday: GET /api/transport-manager/campus-check-ins
 */
const db = supabaseAdmin as any;

export interface StudentActor {
  id: string;
  suspended: boolean;
}

export interface CheckInOk {
  ok: true;
  busNumber: string;
  seatNumber: string | null;
  shiftName: string | null;
  alreadyBoarded: boolean;
  distanceM?: number | null;
  method?: CheckInKind;
}
export interface CheckInFail {
  ok: false;
  code: CheckInErrorCode;
  message: string;
  status: number;
  distanceM?: number;
}
export type CheckInResult = CheckInOk | CheckInFail;

/** HTTP status per error code. */
export const CHECK_IN_STATUS: Record<CheckInErrorCode, number> = {
  NO_RIDE: 404,
  BUS_GPS_OFFLINE: 409,
  TOO_FAR: 403,
  LOW_ACCURACY: 422,
  MOCK_LOCATION: 403,
  LOCATION_NEEDED: 400,
  WAIT: 429,
  SUSPENDED: 403,
  METHOD_DISABLED: 403,
  WRONG_BUS: 403,
  WRONG_CAMPUS: 403,
  EXPIRED: 410,
  INVALID_CODE: 400,
  RETIRED_CODE: 410,
  ESP32_OFF: 403,
  REPLAY: 409,
  DOOR_TOO_FAR: 403,
  FAILED: 500,
};

export function fail(code: CheckInErrorCode, ctx: CheckInMessageContext = {}): CheckInFail {
  return {
    ok: false,
    code,
    message: checkInMessage(code, ctx),
    status: CHECK_IN_STATUS[code],
    ...(ctx.distanceM != null && Number.isFinite(Number(ctx.distanceM)) ? { distanceM: Math.round(Number(ctx.distanceM)) } : {}),
  };
}

/** The student row of a signed-in student (session → students.user_id), or null. */
export async function studentOfUser(userId: string): Promise<StudentActor | null> {
  const { data } = await db.from("students").select("id, transport_access_suspended").eq("user_id", userId).maybeSingle();
  return data?.id ? { id: String(data.id), suspended: Boolean(data.transport_access_suspended) } : null;
}

/** One attempt per `seconds` per key (Redis NX). Allows when Redis is missing or down (rate limit only). */
export async function oncePer(key: string, seconds: number): Promise<boolean> {
  if (!redis) return true;
  try {
    return (await redis.set(key, "1", { nx: true, ex: seconds })) === "OK";
  } catch {
    return true;
  }
}

export const CHECK_IN_RATE_LIMIT_SEC = 10;

async function markOnce(kind: CheckInKind, student: StudentActor, userId: string, ride: RideNow, extra: { campusName?: string | null; distanceM?: number | null; latitude?: number | null; longitude?: number | null }): Promise<CheckInResult> {
  try {
    const r = await markBoardedOnce({ kind, studentId: student.id, userId, ride, ...extra });
    return { ok: true, busNumber: r.busNumber, seatNumber: r.seatNumber, shiftName: r.shiftName, alreadyBoarded: r.alreadyBoarded, method: kind };
  } catch (e) {
    console.error(`[check-in:${kind}]`, (e as Error).message);
    return fail("FAILED");
  }
}

export interface GpsCheckInInput {
  latitude?: number | null;
  longitude?: number | null;
  accuracyM?: number | null;
  mocked?: boolean | null;
  source: "app" | "web";
}

/** GPS check-in on the student's own booked bus for the shift happening now. */
export async function gpsCheckIn(student: StudentActor, userId: string, input: GpsCheckInInput): Promise<CheckInResult> {
  if (student.suspended) return fail("SUSPENDED");
  const where = { studentId: student.id };
  if (!(await isBoardingMethodOn("gps", where))) return fail("METHOD_DISABLED");
  if (input.latitude == null || input.longitude == null) return fail("LOCATION_NEEDED");
  if (!(await oncePer(`ratelimit:gps-check-in:${student.id}`, CHECK_IN_RATE_LIMIT_SEC))) return fail("WAIT");
  const ride = await findRideNow(student.id);
  if (!ride) return fail("NO_RIDE");
  if (ride.status === "BOARDED") {
    return { ok: true, busNumber: ride.busNumber, seatNumber: ride.seatNumber, shiftName: ride.shiftName, alreadyBoarded: true, distanceM: null };
  }
  const [bus, radiusM] = await Promise.all([busPositionNow(ride.busId), gpsCheckInRadiusM(where)]);
  const d = gpsCheckInDecision({
    phone: { latitude: input.latitude, longitude: input.longitude },
    accuracyM: input.accuracyM,
    mocked: input.mocked,
    bus,
    radiusM,
  });
  if (!d.ok) {
    if (d.code === "MOCK_LOCATION") await flagFakeGps(student.id, ride, "gps");
    return fail(d.code, { busNumber: ride.busNumber, distanceM: d.distanceM });
  }
  const r = await markOnce("gps", student, userId, ride, { distanceM: d.distanceM, latitude: input.latitude, longitude: input.longitude });
  return r.ok ? { ...r, distanceM: d.distanceM } : r;
}

/** Trust incident FAKE_GPS (docs/STUDENT_TRUST.md). Best effort: the refusal stands either way. */
async function flagFakeGps(studentId: string, ride: RideNow, source: "gps" | "door") {
  await addFlag({ studentId, kind: "FAKE_GPS", busId: ride.busId, bookingId: ride.bookingId, details: { source, busNumber: ride.busNumber } }).catch(() => null);
}

export interface CodeCheckInInput {
  code: string;
  latitude?: number | null;
  longitude?: number | null;
  /** Door scans: phone fix accuracy (m) and Android mock-location flag (docs/STUDENT_TRUST.md "Door display scan"). */
  accuracyM?: number | null;
  mocked?: boolean | null;
}

/**
 * Door display scan location rule (docs/STUDENT_TRUST.md): the same decision as GPS check-in against the bus's live
 * position. Mocked → MOCK_LOCATION + FAKE_GPS; too far → DOOR_TOO_FAR + DOOR_CODE_FAR; no live bus position → accept
 * (a missing bus fix must not block students). A missing accuracy is not refused here (older app builds).
 */
async function doorLocationCheck(student: StudentActor, ride: RideNow, input: CodeCheckInInput): Promise<CheckInFail | null> {
  if (input.mocked) {
    await flagFakeGps(student.id, ride, "door");
    return fail("MOCK_LOCATION");
  }
  const [bus, radiusM] = await Promise.all([busPositionNow(ride.busId), gpsCheckInRadiusM({ studentId: student.id })]);
  const d = gpsCheckInDecision({
    phone: { latitude: input.latitude!, longitude: input.longitude! },
    accuracyM: input.accuracyM ?? 0,
    mocked: false,
    bus,
    radiusM,
  });
  if (d.ok || d.code === "BUS_GPS_OFFLINE") return null;
  if (d.code === "TOO_FAR") {
    await addFlag({ studentId: student.id, kind: "DOOR_CODE_FAR", busId: ride.busId, bookingId: ride.bookingId, details: { distanceM: d.distanceM ?? null, busNumber: ride.busNumber } }).catch(() => null);
    return fail("DOOR_TOO_FAR", { busNumber: ride.busNumber, distanceM: d.distanceM });
  }
  return fail(d.code, { busNumber: ride.busNumber, distanceM: d.distanceM });
}

async function busNumberOf(busId: string | number): Promise<string> {
  const { data } = await db.from("buses").select("bus_number").eq("id", Number(busId)).maybeSingle();
  return data?.bus_number != null ? String(data.bus_number) : String(busId);
}

async function campusName(campusId: string): Promise<string | null> {
  const { data } = await db.from("campuses").select("name").eq("id", campusId).maybeSingle();
  return data?.name ? String(data.name) : null;
}

/**
 * Check-in with a scanned rolling code: the conductor's live QR (`crew`), the transport manager's campus QR
 * (`campus`) or the ESP32 door display (`door`, only while `dynamicQr` is on). Always the student's own booking
 * for the shift now: no walk-on bookings, no seat claiming.
 */
export async function codeCheckIn(student: StudentActor, userId: string, input: CodeCheckInInput): Promise<CheckInResult> {
  if (student.suspended) return fail("SUSPENDED");
  const shape = parseScannedCode(input.code).shape;
  if (shape === "retired") return fail("RETIRED_CODE");
  if (shape === "invalid") return fail("INVALID_CODE");
  const v = await verifyCode(input.code, student.id);
  if (!v.ok) return fail(v.code);
  const location = { latitude: input.latitude ?? null, longitude: input.longitude ?? null };

  if (v.kind === "campus") {
    const own = await campusOfStudent(student.id);
    if (!own || own !== v.campusId) return fail("WRONG_CAMPUS");
    const ride = await findRideNow(student.id);
    if (!ride) return fail("NO_RIDE");
    return markOnce("campus", student, userId, ride, { campusName: await campusName(v.campusId!), ...location });
  }

  const busId = v.busId!;
  const door = v.kind === "door";
  if (door && !(await isDoorDisplayOnForBus(busId))) return fail("ESP32_OFF");
  if (door && (location.latitude == null || location.longitude == null)) return fail("LOCATION_NEEDED");
  const ride = await findRideNow(student.id);
  if (!ride) return fail("NO_RIDE");
  if (String(ride.busId) !== String(busId)) return fail("WRONG_BUS", { busNumber: ride.busNumber, qrBusNumber: await busNumberOf(busId) });
  if (door) {
    const refused = await doorLocationCheck(student, ride, input);
    if (refused) return refused;
  }
  return markOnce(v.kind, student, userId, ride, location);
}

export interface BoardingOptions {
  bus: { busNumber: string; shiftName: string | null; seatNumber: string | null; departs: string | null } | null;
  methods: { gps: boolean; gpsRadiusM: number; faceIdOnMyBus: boolean; rfid: boolean; esp32: boolean };
  faceIdRequiredAtOnboarding: boolean;
}

/** What the student's "How to board" screen shows: their bus (shift now, else next today) and the methods on. */
/** The door screen card: the check is live for this bus (switched on and a door display installed). */
async function doorScreenOnBus(busId: number | string): Promise<boolean> {
  return isDoorDisplayLiveForBus(busId);
}

export async function boardingOptions(studentId: string): Promise<BoardingOptions> {
  const ride = await findNextRideToday(studentId);
  const where = { studentId };
  const [gps, gpsRadiusM, faceIdOnMyBus, rfid, esp32, faceIdRequired] = await Promise.all([
    isBoardingMethodOn("gps", where),
    gpsCheckInRadiusM(where),
    ride ? isFaceIdOnForBus(ride.busId) : Promise.resolve(false),
    // RFID live on the student's ride bus (reader installed and switched on); no ride today: hidden.
    ride ? isRfidLiveForBus(ride.busId) : Promise.resolve(false),
    ride ? doorScreenOnBus(ride.busId) : Promise.resolve(false),
    isFaceIdRequiredAtOnboarding(where),
  ]);
  return {
    bus: ride ? { busNumber: ride.busNumber, shiftName: ride.shiftName, seatNumber: ride.seatNumber, departs: ride.departs } : null,
    methods: { gps, gpsRadiusM, faceIdOnMyBus, rfid, esp32 },
    faceIdRequiredAtOnboarding: faceIdRequired,
  };
}

export interface CampusCheckIn {
  name: string;
  studentIdCode: string | null;
  busNumber: string;
  seatNumber: string | null;
  at: string;
}

/** Start of today in IST as an ISO instant. */
function todayStartIso(now: Date = new Date()): string {
  return new Date(`${getTodayIST(now)}T00:00:00+05:30`).toISOString();
}

/** Today's campus-QR check-ins of students of one campus, newest first (max 200). */
export async function campusCheckInsToday(campusId: string, now: Date = new Date()): Promise<CampusCheckIn[]> {
  const { data: rows } = await db
    .from("attendance_records")
    .select("student_id, bus_id, reservation_id, timestamp")
    .eq("method", "CAMPUS_ROLLING_QR")
    .gte("timestamp", todayStartIso(now))
    .order("timestamp", { ascending: false })
    .limit(500);
  const list = (rows || []) as { student_id: string | null; bus_id: number | null; reservation_id: string | null; timestamp: string | null }[];
  const studentIds = Array.from(new Set(list.map((r) => r.student_id).filter(Boolean))) as string[];
  if (!studentIds.length) return [];
  const { data: students } = await db.from("students").select("id, full_name, student_id_code, campus_id").in("id", studentIds).eq("campus_id", campusId);
  const byStudent = new Map<string, { full_name: string | null; student_id_code: string | null }>(((students || []) as any[]).map((s) => [String(s.id), s]));
  const mine = list.filter((r) => r.student_id && byStudent.has(r.student_id)).slice(0, 200);
  if (!mine.length) return [];
  const busIds = Array.from(new Set(mine.map((r) => r.bus_id).filter((b) => b != null))) as number[];
  const bookingIds = Array.from(new Set(mine.map((r) => r.reservation_id).filter(Boolean))) as string[];
  const [{ data: buses }, { data: bookings }] = await Promise.all([
    busIds.length ? db.from("buses").select("id, bus_number").in("id", busIds) : Promise.resolve({ data: [] }),
    bookingIds.length ? db.from("bus_reservations").select("id, chosen_seat").in("id", bookingIds) : Promise.resolve({ data: [] }),
  ]);
  const busNo = new Map<string, string>(((buses || []) as any[]).map((b) => [String(b.id), String(b.bus_number)]));
  const seat = new Map<string, string | null>(((bookings || []) as any[]).map((b) => [String(b.id), b.chosen_seat ?? null]));
  return mine.map((r) => {
    const s = byStudent.get(r.student_id!)!;
    return {
      name: s.full_name || "Name not set",
      studentIdCode: s.student_id_code ?? null,
      busNumber: r.bus_id != null ? busNo.get(String(r.bus_id)) ?? String(r.bus_id) : "",
      seatNumber: r.reservation_id ? seat.get(r.reservation_id) ?? null : null,
      at: r.timestamp || "",
    };
  });
}

/** JSON body + HTTP status for a check-in result (routes call this). Never includes trip ids. */
export function checkInResponseBody(r: CheckInResult): { body: Record<string, unknown>; status: number } {
  if (r.ok) {
    const { ok: _ok, ...rest } = r;
    return { body: { success: true, ...rest }, status: 200 };
  }
  return {
    body: { success: false, code: r.code, message: r.message, ...(r.distanceM != null ? { distanceM: r.distanceM } : {}) },
    status: r.status,
  };
}

/** The acting student of a session, or the refusal (401 no session, 403 not a student, 404 no student row). */
export async function studentFromSession(
  session: { userId: string; role: string } | null
): Promise<{ ok: true; student: StudentActor } | { ok: false; status: number; body: Record<string, unknown> }> {
  if (!session) return { ok: false, status: 401, body: { success: false, error: "Authentication required." } };
  if (String(session.role).toLowerCase() !== "student") {
    return { ok: false, status: 403, body: { success: false, error: "Only students can check themselves in." } };
  }
  const student = await studentOfUser(session.userId);
  if (!student) return { ok: false, status: 404, body: { success: false, error: "No student profile for this account." } };
  return { ok: true, student };
}

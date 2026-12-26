import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheDel, cacheSet } from "@/lib/redis";
import { getTodayIST } from "@/lib/time-manager";
import { minutesOf, pickScanBooking, shiftEndMin, type ScanBooking } from "@/lib/trips/auto-run";
import { autoRunTrip } from "@/lib/trips/auto-run-server";
import { assignTripSeats } from "@/lib/students/seating";
import { busLabel } from "@/lib/attendance/scan-scope";
import { distanceMeters } from "@/lib/boarding/roll-call-rules";
import { BUS_FIX_MAX_AGE_SEC, type BusPosition } from "@/lib/telematics/bus-position";

/**
 * Student self check-in on their own booked bus (server-only; spec docs/BOARDING_LAYERS.md).
 * - findRideNow: the booking of the shift happening now (60 min before start until end).
 * - findNextRideToday: shift now, else the next one today (boarding options screen).
 * - markBoardedOnce: one attendance row per kind + run, booking → BOARDED, starts the run, gives a seat.
 * - gpsCheckInDecision (pure): phone vs bus position.
 * Results carry trip ids for server use only; routes must never return them to students.
 */

const db = supabaseAdmin as any;

export type CheckInKind = "gps" | "crew" | "campus" | "door" | "rfid";

export interface RideNow {
  bookingId: string;
  status: string;
  busId: number;
  busNumber: string;
  shiftId: string | null;
  shiftName: string | null;
  seatNumber: string | null;
  /** Internal run id (booking's run, else today's run of the bus for the shift). Never show to students. */
  tripId: string | null;
  /** Shift start, "07:45 AM"; null when unknown. */
  departs: string | null;
}

/** Statuses that never count as a ride. */
export const NOT_A_RIDE = ["CANCELLED", "ABSENT", "SWITCHED", "NO_SHOW"] as const;

const nowMinIst = (now: Date) => {
  const d = new Date(now.getTime() + 5.5 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

/** "07:45" / "07:45:00" → "07:45 AM"; null when not a time. */
export function formatDeparts(time: string | null | undefined): string | null {
  const m = minutesOf(time);
  if (m == null) return null;
  const h = Math.floor(m / 60);
  const h12 = h % 12 || 12;
  return `${String(h12).padStart(2, "0")}:${String(m % 60).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

interface BookingRow {
  id: string;
  bus_id: number | null;
  trip_id: string | null;
  shift_id: string | null;
  chosen_seat: string | null;
  status: string;
  shifts?: { name?: string | null; start_time?: string | null; end_time?: string | null } | null;
  trips?: { departure_time?: string | null; arrival_time?: string | null } | null;
  buses?: { bus_number?: string | number | null } | null;
}

const startTimeOf = (b: BookingRow) => b.shifts?.start_time || b.trips?.departure_time || null;

function toScanBooking(b: BookingRow): ScanBooking {
  const startMin = minutesOf(startTimeOf(b));
  return {
    id: String(b.id),
    busId: b.bus_id == null ? null : Number(b.bus_id),
    tripId: b.trip_id ?? null,
    shiftId: b.shift_id ?? null,
    status: String(b.status),
    startMin,
    endMin: startMin == null ? null : shiftEndMin(startMin, b.shifts?.end_time || b.trips?.arrival_time),
  };
}

async function todaysBookings(studentId: string, today: string): Promise<BookingRow[]> {
  const { data } = await db
    .from("bus_reservations")
    .select("id, bus_id, trip_id, shift_id, chosen_seat, status, shifts(name, start_time, end_time), trips(departure_time, arrival_time), buses(bus_number)")
    .eq("student_id", studentId)
    .eq("reservation_date", today)
    .not("status", "in", `(${NOT_A_RIDE.join(",")})`);
  return ((data || []) as BookingRow[]).filter((b) => !(NOT_A_RIDE as readonly string[]).includes(String(b.status)));
}

async function toRide(b: BookingRow, today: string): Promise<RideNow> {
  const busId = Number(b.bus_id);
  let tripId: string | null = b.trip_id ?? null;
  if (!tripId && b.shift_id) {
    const { data: run } = await db
      .from("trips")
      .select("id")
      .eq("bus_id", busId)
      .eq("shift_id", b.shift_id)
      .eq("trip_date", today)
      .neq("status", "CANCELLED")
      .limit(1)
      .maybeSingle();
    tripId = run?.id ? String(run.id) : null;
  }
  let busNumber = b.buses?.bus_number != null ? String(b.buses.bus_number) : "";
  if (!busNumber) {
    const { data: bus } = await db.from("buses").select("bus_number").eq("id", busId).maybeSingle();
    busNumber = bus?.bus_number != null ? String(bus.bus_number) : String(busId);
  }
  return {
    bookingId: String(b.id),
    status: String(b.status),
    busId,
    busNumber,
    shiftId: b.shift_id ?? null,
    shiftName: b.shifts?.name ?? null,
    seatNumber: b.chosen_seat ?? null,
    tripId,
    departs: formatDeparts(startTimeOf(b)),
  };
}

/** The student's booking for the shift happening now (today, IST), or null. */
export async function findRideNow(studentId: string, now: Date = new Date()): Promise<RideNow | null> {
  const today = getTodayIST(now);
  const rows = await todaysBookings(studentId, today);
  const pick = pickScanBooking(rows.map(toScanBooking), nowMinIst(now));
  const row = pick ? rows.find((r) => String(r.id) === pick.id) : null;
  return row ? toRide(row, today) : null;
}

/** The booking of the shift happening now, else the next one today (by start time), else null. */
export async function findNextRideToday(studentId: string, now: Date = new Date()): Promise<RideNow | null> {
  const today = getTodayIST(now);
  const rows = await todaysBookings(studentId, today);
  const nowMin = nowMinIst(now);
  const scan = rows.map(toScanBooking);
  let pick = pickScanBooking(scan, nowMin);
  if (!pick) {
    pick =
      scan
        .filter((b) => b.busId != null && b.startMin != null && b.startMin >= nowMin)
        .sort((a, b) => a.startMin! - b.startMin!)[0] ?? null;
  }
  const row = pick ? rows.find((r) => String(r.id) === pick!.id) : null;
  return row ? toRide(row, today) : null;
}

// ── GPS distance check (pure) ───────────────────────────────────────────────

export const GPS_MAX_ACCURACY_M = 150;

export type GpsCheckInDecision =
  | { ok: true; distanceM: number }
  | { ok: false; code: "TOO_FAR" | "LOW_ACCURACY" | "MOCK_LOCATION" | "BUS_GPS_OFFLINE"; distanceM?: number };

export function gpsCheckInDecision(p: {
  phone: { latitude: number; longitude: number };
  accuracyM: number | null | undefined;
  mocked?: boolean | null;
  bus: Pick<BusPosition, "latitude" | "longitude" | "ageSec"> | null;
  radiusM: number;
}): GpsCheckInDecision {
  if (p.mocked) return { ok: false, code: "MOCK_LOCATION" };
  const acc = Number(p.accuracyM);
  if (p.accuracyM == null || !Number.isFinite(acc) || acc < 0 || acc > GPS_MAX_ACCURACY_M) return { ok: false, code: "LOW_ACCURACY" };
  const bus = p.bus;
  if (!bus || !Number.isFinite(bus.latitude) || !Number.isFinite(bus.longitude) || bus.ageSec == null || bus.ageSec > BUS_FIX_MAX_AGE_SEC || bus.ageSec < -60) {
    return { ok: false, code: "BUS_GPS_OFFLINE" };
  }
  const d = Math.round(distanceMeters(p.phone, bus));
  return d <= p.radiusM ? { ok: true, distanceM: d } : { ok: false, code: "TOO_FAR", distanceM: d };
}

// ── Marking boarded ─────────────────────────────────────────────────────────

const METHOD: Record<CheckInKind, string> = {
  gps: "GPS_PROXIMITY",
  crew: "CREW_ROLLING_QR",
  campus: "CAMPUS_ROLLING_QR",
  door: "ROLLING_ENCRYPTED_QR",
  rfid: "RFID_VERIFIED",
};

/** `method` and `verified_by` for the attendance row (spec table). Never starts with "Bus camera". */
export function checkInRecordText(kind: CheckInKind, p: { busNumber: string; campusName?: string | null; distanceM?: number | null }): { method: string; verifiedBy: string } {
  const bus = busLabel(p.busNumber);
  const verifiedBy =
    kind === "gps"
      ? `Phone GPS · ${Math.round(Number(p.distanceM ?? 0))} m from ${bus}`
      : kind === "crew"
        ? `Conductor QR · ${bus}`
        : kind === "campus"
          ? p.campusName
            ? `Transport manager QR · ${p.campusName}`
            : "Transport manager QR"
          : kind === "rfid"
            ? `RFID reader · ${bus}`
            : `ESP32 door display · ${bus}`;
  return { method: METHOD[kind], verifiedBy };
}

/** Attendance row id: one per kind, run and student (the booking id when no run exists yet). */
export const checkInAttendanceId = (kind: CheckInKind, ride: Pick<RideNow, "tripId" | "bookingId">, studentId: string) =>
  `att-${kind}-${ride.tripId ?? ride.bookingId}-${studentId}`;

export interface MarkBoardedInput {
  kind: CheckInKind;
  studentId: string;
  userId: string;
  ride: RideNow;
  campusName?: string | null;
  distanceM?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  /** When the student checked in (an RFID tap sent later by a reader that was offline). Default: now. */
  at?: Date;
}

export interface MarkBoardedResult {
  alreadyBoarded: boolean;
  busNumber: string;
  seatNumber: string | null;
  shiftName: string | null;
}

/** Marks the ride boarded once. Throws when the attendance row or the booking cannot be saved. */
export async function markBoardedOnce(input: MarkBoardedInput): Promise<MarkBoardedResult> {
  const { kind, studentId, userId, ride } = input;
  if (ride.status === "BOARDED") {
    return { alreadyBoarded: true, busNumber: ride.busNumber, seatNumber: ride.seatNumber, shiftName: ride.shiftName };
  }
  const atDate = input.at ?? new Date();
  const at = atDate.toISOString();
  const { method, verifiedBy } = checkInRecordText(kind, { busNumber: ride.busNumber, campusName: input.campusName, distanceM: input.distanceM });
  const distance = input.distanceM != null && Number.isFinite(Number(input.distanceM)) ? Math.round(Number(input.distanceM)) : null;

  const att = await db.from("attendance_records").upsert(
    {
      id: checkInAttendanceId(kind, ride, studentId),
      student_id: studentId,
      bus_id: ride.busId,
      trip_id: ride.tripId,
      reservation_id: ride.bookingId,
      method,
      status: "BOARDED",
      verified_by: verifiedBy,
      timestamp: at,
      lock_status: "UNLOCKED",
      unlocked_by: method,
      unlock_timestamp: at,
      ...(distance != null ? { distance_meters: distance } : {}),
      ...(input.latitude != null ? { latitude: input.latitude } : {}),
      ...(input.longitude != null ? { longitude: input.longitude } : {}),
    },
    { onConflict: "id", ignoreDuplicates: true }
  );
  if (att.error) throw new Error(`Could not save attendance: ${att.error.message}`);

  const res = await db
    .from("bus_reservations")
    .update({
      status: "BOARDED",
      boarded_at: at,
      lock_status: "UNLOCKED",
      unlocked_by: method,
      unlock_timestamp: at,
      roaming_status: null,
      ...(distance != null ? { distance_meters: distance } : {}),
      ...(ride.tripId ? { trip_id: ride.tripId } : {}),
    })
    .eq("id", ride.bookingId)
    .neq("status", "BOARDED");
  if (res.error) throw new Error(`Could not update the booking: ${res.error.message}`);

  let seatNumber = ride.seatNumber;
  if (ride.tripId) {
    // A run nobody started yet starts now (same rule as the face scan).
    await autoRunTrip(ride.tripId, "START", "AUTO_BOARDING", `First student checked in (${method})`).catch(() => null);
    if (!seatNumber) {
      await assignTripSeats(ride.tripId, ride.busId).catch(() => 0);
      const { data } = await db.from("bus_reservations").select("chosen_seat").eq("id", ride.bookingId).maybeSingle();
      seatNumber = data?.chosen_seat ?? null;
    }
  }

  const today = getTodayIST(atDate);
  const lock = { lockStatus: "UNLOCKED", unlockedBy: method, distanceMeters: distance ?? 0, busId: ride.busId, busNumber: ride.busNumber, tripId: ride.tripId, timestamp: at, method };
  await Promise.all([
    cacheSet(`attendance:lock:${studentId}:${today}`, lock, 86400).catch(() => false),
    userId && userId !== studentId ? cacheSet(`attendance:lock:${userId}:${today}`, lock, 86400).catch(() => false) : null,
    userId ? Promise.resolve(cacheDel(`ride:v2:${userId}`)).catch(() => false) : null,
    ride.tripId ? Promise.resolve(cacheDel(`roaming:trip:${ride.tripId}`)).catch(() => false) : null,
    Promise.resolve(cacheDel(`roaming:student-trip:${studentId}:${today}`)).catch(() => false),
  ]);

  return { alreadyBoarded: false, busNumber: ride.busNumber, seatNumber, shiftName: ride.shiftName };
}

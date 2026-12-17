/**
 * Who may board whom in POST /api/boarding/scan (pure helpers, no I/O; tested in src/test/scan-scope.test.ts).
 *
 * - Crew (conductor / driver): only students booked on the trip of a bus they crew today.
 * - Managers (transport_manager, transport_admin, admin): any student. Without a trip in the request
 *   (manager scanner) the student's own booking for today is used: a trip in progress, else the next
 *   scheduled one.
 * Messages name the bus number, never a trip id or code.
 */

/** One of the student's bookings for today (bus_reservations joined with its trip and bus). */
export interface TodaysBooking {
  tripId: string;
  busId: number | null;
  busNumber: string | null;
  seat: string | null;
  /** trips.status: SCHEDULED, IN_PROGRESS, DELAYED, COMPLETED, CANCELLED … */
  tripStatus: string | null;
  /** Shift start "HH:MM[:SS]" (IST), used to pick the next scheduled run. */
  startTime: string | null;
}

export type ScanScopeDecision =
  | { ok: true; booking: TodaysBooking | null }
  | { ok: false; code: "WRONG_BUS" | "NO_BUS_TODAY"; message: string };

/** "Bus 37" for "37"; leaves "Bus 37" as is. */
export function busLabel(busNumber: string | null | undefined): string {
  const n = String(busNumber ?? "").trim();
  if (!n) return "another bus";
  return /^bus\b/i.test(n) ? n : `Bus ${n}`;
}

const toMinutes = (t: string | null | undefined): number | null => {
  if (!t || !/^\d{1,2}:\d{2}/.test(t)) return null;
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

const SCHEDULED = new Set(["SCHEDULED", "DELAYED"]);

/**
 * The booking that matters now: a trip IN_PROGRESS, else the next SCHEDULED one (earliest start that is
 * not more than 30 minutes past), else the most recent scheduled one that has not started. Null when none.
 */
export function pickTodaysBooking(bookings: TodaysBooking[], nowMinutes: number): TodaysBooking | null {
  const live = bookings.find((b) => b.tripStatus === "IN_PROGRESS");
  if (live) return live;
  const scheduled = bookings
    .filter((b) => SCHEDULED.has(String(b.tripStatus || "SCHEDULED")))
    .sort((a, b) => (toMinutes(a.startTime) ?? 0) - (toMinutes(b.startTime) ?? 0));
  if (scheduled.length === 0) return null;
  const next = scheduled.find((b) => (toMinutes(b.startTime) ?? 0) >= nowMinutes - 30);
  return next || scheduled[scheduled.length - 1];
}

/** Crew may board a student only when the student is booked on the crew's trip. */
export function crewScanDecision(tripId: string, bookings: TodaysBooking[], nowMinutes: number): ScanScopeDecision {
  const own = bookings.find((b) => b.tripId === tripId);
  if (own) return { ok: true, booking: own };
  const other = pickTodaysBooking(bookings, nowMinutes) || bookings[0] || null;
  if (other) {
    return { ok: false, code: "WRONG_BUS", message: `This student is booked on ${busLabel(other.busNumber)}, not your bus.` };
  }
  return { ok: false, code: "NO_BUS_TODAY", message: "No bus booked today for this student, so they cannot board your bus." };
}

/** Manager scanner without a trip: board the student on their own booking for today. */
export function managerScanDecision(bookings: TodaysBooking[], nowMinutes: number, busId?: number | null): ScanScopeDecision {
  const pool = busId ? bookings.filter((b) => b.busId === busId) : bookings;
  const booking = pickTodaysBooking(pool, nowMinutes);
  if (!booking) return { ok: false, code: "NO_BUS_TODAY", message: "No bus booked today for this student." };
  return { ok: true, booking };
}

/**
 * Class-time early-leave rules apply strictly on Campus -> Home departures.
 * Bidirectional corridors store route.direction as HOME_TO_CAMPUS, so shift.direction is authoritative.
 */
export function resolveEffectiveTripDirection(
  shiftDirection: string | null | undefined,
  routeDirection: string | null | undefined
): string {
  return shiftDirection || routeDirection || "HOME_TO_CAMPUS";
}

export function isLeavingCampusTrip(
  shiftDirection: string | null | undefined,
  routeDirection: string | null | undefined
): boolean {
  return resolveEffectiveTripDirection(shiftDirection, routeDirection) === "CAMPUS_TO_HOME";
}

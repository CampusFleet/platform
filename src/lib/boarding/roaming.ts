/**
 * Seat-hold / roaming helpers for /api/boarding/roaming (pure, no I/O). Tests: src/test/roaming-scope.test.ts.
 */

export interface RoamingTrip {
  id: string;
  bus_id: number | string | null;
  shift_id: string | null;
}

export interface RoamingBookingRow {
  id: string;
  trip_id: string | null;
  bus_id: number | string | null;
  shift_id: string | null;
  reservation_date: string | null;
  status: string;
}

/**
 * The student's booking for `today` (IST, YYYY-MM-DD) on this trip: same trip_id, or no trip_id yet but the
 * same bus and shift. Bookings of another day are never picked. A trip_id match wins over a bus + shift match.
 */
export function pickRoamingBooking<T extends RoamingBookingRow>(rows: T[], trip: RoamingTrip, today: string, status = "CONFIRMED"): T | null {
  const sameDay = rows.filter((r) => r.reservation_date === today && r.status === status);
  const byTrip = sameDay.find((r) => r.trip_id != null && r.trip_id === trip.id);
  if (byTrip) return byTrip;
  if (trip.bus_id == null || !trip.shift_id) return null;
  return (
    sameDay.find((r) => r.trip_id == null && String(r.bus_id) === String(trip.bus_id) && String(r.shift_id) === String(trip.shift_id)) ?? null
  );
}

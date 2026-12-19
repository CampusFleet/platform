import type { PublicRide, RideLive, RideStop } from "./ride";
import { minutesOf, shiftEndMin } from "@/lib/trips/auto-run";

/**
 * Times shown on "My Commute" (pure). Planned times are shift start + route stop offsets; when the bus is
 * running late, the live delay is added to the estimates. Returns "HH:MM" (24 h) or null when not known.
 */
export interface RideTimes {
  departs: string | null;
  atMyStop: string | null;
  /** Where the trip ends for this student: campus on the way in, the student's stop on the way home. */
  reachLabel: "Reaches campus" | "Reaches your stop";
  reaches: string | null;
  /** Minutes from boarding to arrival, when both ends are known. */
  rideMinutes: number | null;
  /** Live delay added, or a stop time estimated from road time. */
  estimated: boolean;
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMin = (m: number) => {
  const x = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
};
const plus = (t: string | null, mins: number) => (t ? fromMin(toMin(t) + mins) : null);

export function rideTimes(ride: Pick<PublicRide, "departureTime" | "arrivalTime" | "direction" | "stops" | "myStopId">, delayMinutes = 0): RideTimes {
  const delay = Math.max(0, Math.round(delayMinutes || 0));
  const stops: RideStop[] = [...ride.stops].sort((a, b) => a.order - b.order);
  const mine = stops.find((s) => s.id === ride.myStopId) ?? null;
  const last = stops[stops.length - 1] ?? null;
  const goingHome = ride.direction === "CAMPUS_TO_HOME";
  const atMyStop = plus(mine?.plannedTime ?? null, delay);
  // Inbound: last stop's planned time, else the shift end time. Outbound: the student's own stop.
  const reaches = goingHome ? atMyStop : plus(last && last.id !== mine?.id ? last.plannedTime : null, delay) ?? plus(ride.arrivalTime, delay);
  const boardAt = goingHome ? plus(ride.departureTime, delay) : atMyStop;
  const rideMinutes = boardAt && reaches ? ((toMin(reaches) - toMin(boardAt)) + 1440) % 1440 || null : null;
  return {
    departs: ride.departureTime,
    atMyStop,
    reachLabel: goingHome ? "Reaches your stop" : "Reaches campus",
    reaches,
    rideMinutes,
    estimated: delay > 0 || Boolean(mine?.estimatedTime) || Boolean(!goingHome && last?.estimatedTime),
  };
}

/**
 * True once a scheduled ride's shift end time has passed (IST).
 * Uses shift end time (falling back to start + 2 h when missing or <= start).
 */
export function isRideEnded(
  ride: Pick<PublicRide, "tripDate" | "departureTime" | "arrivalTime">,
  nowMs = Date.now()
): boolean {
  if (!ride.tripDate) return false;
  const ist = new Date(nowMs + 5.5 * 3600_000);
  const today = ist.toISOString().slice(0, 10);
  if (ride.tripDate < today) return true;
  if (ride.tripDate > today) return false;
  const nowMin = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const startMin = minutesOf(ride.departureTime);
  const endMin = startMin != null ? shiftEndMin(startMin, ride.arrivalTime) : minutesOf(ride.arrivalTime);
  return endMin != null && nowMin >= endMin;
}

/**
 * Formats a ride's YYYY-MM-DD (IST) date for My Commute without hydration mismatch or fake placeholders.
 * - Rejects malformed dates (returns null instead of "undefined").
 * - When nowMs is null (SSR before hydration), returns a deterministic short date (e.g. "19 Dec").
 * - Distinguishes Today / Tomorrow / Yesterday, weekday + date within 2–6 days, and explicit date beyond that.
 */
export function formatRideDateLabel(tripDate: string | null | undefined, nowMs: number | null): string | null {
  if (!tripDate || !/^\d{4}-\d{2}-\d{2}$/.test(tripDate)) return null;
  const parsed = new Date(`${tripDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== tripDate) return null;

  const shortDate = parsed.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  if (nowMs == null) return shortDate;

  const istTodayStr = new Date(nowMs + 5.5 * 3600_000).toISOString().slice(0, 10);
  const istTodayMs = new Date(`${istTodayStr}T00:00:00Z`).getTime();
  const diffDays = Math.round((parsed.getTime() - istTodayMs) / 86_400_000);

  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Tomorrow";
  if (diffDays === -1) return "Yesterday";
  if (diffDays >= 2 && diffDays <= 6) {
    const weekday = parsed.toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
    return `${weekday}, ${shortDate}`;
  }
  const sameYear = tripDate.slice(0, 4) === istTodayStr.slice(0, 4);
  return sameYear
    ? shortDate
    : parsed.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/**
 * Effective status shown to riders: keeps CANCELLED, IN_PROGRESS and COMPLETED as-is, and treats a
 * SCHEDULED / DELAYED trip as COMPLETED once the rider's reservation is ABSENT or the shift end time has passed.
 */
export function resolveRideStatus(
  rawStatus: RideLive["status"],
  ride: Pick<PublicRide, "tripDate" | "departureTime" | "arrivalTime">,
  reservationStatus?: string | null,
  nowMs = Date.now()
): RideLive["status"] {
  if (rawStatus === "SCHEDULED" || rawStatus === "DELAYED") {
    if (reservationStatus === "ABSENT" || isRideEnded(ride, nowMs)) return "COMPLETED";
  }
  return rawStatus;
}

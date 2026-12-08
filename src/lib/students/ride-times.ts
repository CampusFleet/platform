import type { PublicRide, RideStop } from "./ride";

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

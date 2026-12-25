import { UNKNOWN_DRIVE_MIN } from "@/lib/fleet/bus-day";
/**
 * Final boarding chart (shifts.booking_cutoff_minutes) advice. Pure, tested in src/test/fleet-standby.test.ts.
 *
 * A standby bus waits at its depot until the chart of its evening run locks (src/lib/fleet/standby-server.ts).
 * If it is called then, it must still reach campus by departure: so the cutoff should be at least the longest
 * depot → campus drive of the shift's campus depots plus a margin (the 5-minute cron and getting going).
 * Advice only: a lower cutoff still saves.
 */
export const CUTOFF_MARGIN_MIN = 10;
/** Longest depot → campus drive; a depot without a worked-out drive counts as 60 min. Null when there are no depots. */
export function longestDepotDriveMinutes(campusDepotDrivesMin: Array<number | null | undefined>): number | null {
  if (!campusDepotDrivesMin.length) return null;
  return Math.max(...campusDepotDrivesMin.map((d) => (typeof d === "number" && Number.isFinite(d) && d > 0 ? Math.ceil(d) : UNKNOWN_DRIVE_MIN)));
}
/** max(depot → campus drive, unknown = 60) + 10, rounded up to 5 minutes. Null when the campus has no depots. */
export function recommendedCutoffMinutes(campusDepotDrivesMin: Array<number | null | undefined>): number | null {
  const longest = longestDepotDriveMinutes(campusDepotDrivesMin);
  if (longest == null) return null;
  return Math.ceil((longest + CUTOFF_MARGIN_MIN) / 5) * 5;
}
export type CutoffAdvice = "ok" | "warn";
export function cutoffAdvice(cutoff: number, recommended: number | null): CutoffAdvice {
  if (recommended == null || !Number.isFinite(cutoff)) return "ok";
  return cutoff < recommended ? "warn" : "ok";
}
export const CUTOFF_WARNING = "Lower than recommended: a standby bus at the depot may not reach campus in time.";
/** Hint under "Final boarding chart (minutes before departure)". */
export function cutoffHint(longestDriveMin: number, recommendedMin: number): string {
  return `Recommended: at least ${recommendedMin} min (longest depot drive ${longestDriveMin} min + ${CUTOFF_MARGIN_MIN}). Then a bus waiting at its depot can still reach campus after the chart locks.`;
}

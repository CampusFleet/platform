/**
 * Runs that start and end by themselves (pure; tests in src/test/auto-run.test.ts).
 *
 * The Lagaam recorder only sends data while the bus engine is on, so "recorder online" = engine on.
 * - Start: the recorder is online inside a run's window (45 min before the shift starts until it ends).
 *   If two runs of the bus fit, the earliest one that has not run starts. Never while another run of the
 *   bus is in progress.
 * - End: the engine goes off within 300 m of the run's last stop, or the recorder has been offline for
 *   15 minutes (a short 4G drop does not end it), or 90 minutes after the shift ends.
 * - Face scan picks the student's booking for the shift happening now (60 min before start until the end).
 * Times are minutes since midnight IST.
 */

export const START_LEAD_MIN = 45;
export const END_GRACE_MIN = 90;
export const OFFLINE_END_MIN = 15;
export const NEAR_LAST_STOP_M = 300;
export const SCAN_LEAD_MIN = 60;
/** A shift without an end time is treated as two hours long. */
export const DEFAULT_SHIFT_MIN = 120;

/** "07:45" or "07:45:00" → 465; null when missing or not a time. */
export function minutesOf(time: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(time || ""));
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** End of a shift in minutes (start + 2 h when the end time is missing or before the start). */
export function shiftEndMin(startMin: number, endTime: string | null | undefined): number {
  const end = minutesOf(endTime);
  return end != null && end > startMin ? end : startMin + DEFAULT_SHIFT_MIN;
}

export interface RunWindow {
  id: string;
  status: string;
  /** Shift start (minutes). Runs without a start time never start by themselves. */
  startMin: number | null;
  endMin: number | null;
}

/** The run to start now for one bus, or null (another run is running, or none fits). */
export function pickRunToStart(runs: RunWindow[], nowMin: number): RunWindow | null {
  if (runs.some((r) => r.status === "IN_PROGRESS")) return null;
  const fits = runs
    .filter((r) => (r.status === "SCHEDULED" || r.status === "DELAYED") && r.startMin != null)
    .filter((r) => {
      const end = r.endMin ?? r.startMin! + DEFAULT_SHIFT_MIN;
      return nowMin >= r.startMin! - START_LEAD_MIN && nowMin <= end;
    })
    .sort((a, b) => a.startMin! - b.startMin!);
  return fits[0] ?? null;
}

export type EndReason = "ENGINE_OFF_AT_END" | "OFFLINE" | "SHIFT_OVER";

/** Why a running run should end now, or null to keep it running. */
export function shouldEndRun(p: {
  endMin: number | null;
  startMin: number | null;
  startedAtMs: number | null;
  recorderOnline: boolean;
  offlineSinceMs: number | null;
  /** Distance from the bus's last known position to the run's last stop; null when unknown. */
  metersToLastStop: number | null;
  nowMs: number;
  nowMin: number;
}): EndReason | null {
  const end = p.endMin ?? (p.startMin != null ? p.startMin + DEFAULT_SHIFT_MIN : null);
  if (end != null && p.nowMin >= end + END_GRACE_MIN) return "SHIFT_OVER";
  if (p.recorderOnline) return null;
  if (p.metersToLastStop != null && p.metersToLastStop <= NEAR_LAST_STOP_M) return "ENGINE_OFF_AT_END";
  if (p.offlineSinceMs != null) {
    const since = Math.max(p.offlineSinceMs, p.startedAtMs ?? 0);
    if (p.nowMs - since >= OFFLINE_END_MIN * 60_000) return "OFFLINE";
  }
  return null;
}

export interface ScanBooking {
  id: string;
  busId: number | null;
  tripId: string | null;
  shiftId: string | null;
  status: string;
  startMin: number | null;
  endMin: number | null;
}

const SKIP = new Set(["CANCELLED", "ABSENT", "SWITCHED"]);

/**
 * The booking a face scan marks: the student's booking for the shift happening now (from 60 min before
 * its start until its end). When two overlap, the one whose start is nearest to now. Null when none.
 */
export function pickScanBooking(bookings: ScanBooking[], nowMin: number): ScanBooking | null {
  const open = bookings.filter((b) => !SKIP.has(b.status) && b.busId != null && b.startMin != null);
  const now = open.filter((b) => {
    const end = b.endMin ?? b.startMin! + DEFAULT_SHIFT_MIN;
    return nowMin >= b.startMin! - SCAN_LEAD_MIN && nowMin <= end;
  });
  now.sort((a, b) => Math.abs(a.startMin! - nowMin) - Math.abs(b.startMin! - nowMin));
  return now[0] ?? null;
}

/** The stop a run ends at: the campus for a morning run, the far end for an evening run on a commuter corridor. */
export function endStopIndex(stopCount: number, shiftDirection: string | null | undefined, routeKindOrLegacyDir: string | null | undefined): number {
  if (stopCount <= 0) return -1;
  const reversed = shiftDirection === "CAMPUS_TO_HOME" && routeKindOrLegacyDir !== "INTER_CAMPUS" && routeKindOrLegacyDir !== "CAMPUS_TO_HOME";
  return reversed ? 0 : stopCount - 1;
}

/**
 * The bus to show on the student's pass: the booking of the shift happening now, else today's next one,
 * else the last one of the day. Null when nothing is booked today.
 */
export function pickPassBooking<T extends ScanBooking>(bookings: T[], nowMin: number): T | null {
  const now = pickScanBooking(bookings, nowMin) as T | null;
  if (now) return now;
  const open = bookings.filter((b) => !SKIP.has(b.status) && b.busId != null && b.startMin != null).sort((a, b) => a.startMin! - b.startMin!);
  return open.find((b) => b.startMin! >= nowMin) ?? open[open.length - 1] ?? null;
}

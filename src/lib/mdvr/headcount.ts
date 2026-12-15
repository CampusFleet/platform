/**
 * Head-count rules (pure, tested). A picture "over" = people seen minus crew allowance is higher than
 * boarded riders + tolerance. Alert after `STREAK` pictures in a row over, then stay quiet for `COOLDOWN_S`.
 * Overlapping cameras: use the highest count of one round, never the sum (the same person may be in two views).
 */
export const STREAK = 3;
export const COOLDOWN_S = 15 * 60;
/** Below this speed the doors may be open and people moving, so counts are not used. */
export const MOVING_KMH = 5;

export function roundCount(perChannel: { people: number; crewAllowance: number }[]): number {
  return perChannel.reduce((m, c) => Math.max(m, Math.max(0, c.people - c.crewAllowance)), 0);
}

export function isOver(count: number, boarded: number, tolerance: number): boolean {
  return count > boarded + tolerance;
}

/** Next streak value after one round. */
export function nextStreak(prev: number, over: boolean): number {
  return over ? prev + 1 : 0;
}

/** Empty-bus check after a run ends: look from this many minutes after the end until `EMPTY_CHECK_UNTIL_MIN`. */
export const EMPTY_CHECK_FROM_MIN = 3;
export const EMPTY_CHECK_UNTIL_MIN = 20;
/** Pictures in a row that must still show someone before the alert (one picture can catch a person walking off). */
export const EMPTY_STREAK = 2;
/** Is the bus in the empty-check window after its run ended (pure)? */
export function inEmptyCheckWindow(endedAtMs: number, nowMs: number): boolean {
  const min = (nowMs - endedAtMs) / 60_000;
  return min >= EMPTY_CHECK_FROM_MIN && min <= EMPTY_CHECK_UNTIL_MIN;
}


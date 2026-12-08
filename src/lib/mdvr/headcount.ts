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

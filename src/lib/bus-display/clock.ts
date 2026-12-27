/**
 * Door display clock rules (pure). The DS3231 drifts up to ~0.2 s a day, so the server follows each display's clock
 * offset instead of assuming it is exact (like TOTP resynchronisation, RFC 6238 §6):
 *   - An engineer's setup or check measures the offset and sets the "anchor".
 *   - Each student scan nudges the offset toward what it saw, but never more than the drift a DS3231 can have since
 *     the anchor (2 s + 0.4 s per day). Students sending old codes on purpose cannot walk the window back.
 *   - Students are accepted within ±2 steps (±4 s) of the display's clock (docs/STUDENT_TRUST.md).
 */

export const STEP_MS = 2000;
export const STUDENT_TOLERANCE_STEPS = 2;
/** An engineer check further off than this needs a new setup (it sets the clock). */
export const MAX_CHECK_OFFSET_MS = 60_000;
export const LEARN_RATE = 0.1;
export const DRIFT_BASE_MS = 2000;
export const DRIFT_PER_DAY_MS = 400;
export const MAX_LEARNED_SHIFT_MS = 30_000;
/** Without a check for this long, the engineer list says "Check the clock". */
export const CHECK_AFTER_DAYS = 30;

export const blockAt = (timeMs: number) => Math.floor(timeMs / STEP_MS);

/** Where the display's clock is now, in blocks. */
export const expectedBlock = (nowMs: number, offsetMs: number) => blockAt(nowMs + offsetMs);

export function stepsOff(block: number, nowMs: number, offsetMs: number): number {
  return block - expectedBlock(nowMs, offsetMs);
}

export const inStudentWindow = (block: number, nowMs: number, offsetMs: number) => Math.abs(stepsOff(block, nowMs, offsetMs)) <= STUDENT_TOLERANCE_STEPS;

/** Offset seen from a scanned code (middle of its 2 s block). Biased by scan delay, which the window absorbs. */
export const offsetFromBlock = (block: number, nowMs: number) => block * STEP_MS + STEP_MS / 2 - nowMs;

/** Offset from the board's own clock reading over USB. */
export const offsetFromDevice = (deviceTimeMs: number, ageMs: number, nowMs: number) => deviceTimeMs + Math.max(0, Math.min(ageMs, 30_000)) - nowMs;

/** How far student scans may move the offset away from the last engineer measurement. */
export function driftAllowanceMs(anchorAtMs: number | null, nowMs: number): number {
  const days = anchorAtMs === null ? 0 : Math.max(0, (nowMs - anchorAtMs) / 86_400_000);
  return Math.min(MAX_LEARNED_SHIFT_MS, DRIFT_BASE_MS + DRIFT_PER_DAY_MS * days);
}

/** New offset after a student scan (rounded to whole ms). */
export function learnOffset(o: { offsetMs: number; anchorOffsetMs: number; anchorAtMs: number | null; nowMs: number; seenMs: number }): number {
  const next = o.offsetMs + LEARN_RATE * (o.seenMs - o.offsetMs);
  const allow = driftAllowanceMs(o.anchorAtMs, o.nowMs);
  return Math.round(Math.max(o.anchorOffsetMs - allow, Math.min(o.anchorOffsetMs + allow, next)));
}

export function needsClockCheck(lastCheckedAt: string | null, activatedAt: string | null, nowMs: number): boolean {
  const ref = lastCheckedAt ?? activatedAt;
  if (!ref) return false;
  return nowMs - Date.parse(ref) > CHECK_AFTER_DAYS * 86_400_000;
}

/** When the developer is told about an error (pure; tests in src/test/error-inbox.test.ts). */
export function shouldAlert(r: { isNew: boolean; reopened: boolean; lastHour: number; prevHour: number; status?: string }): boolean {
  if (r.status === "ignored") return false;
  if (r.isNew || r.reopened) return true;
  // Spike: at least 10 in the last hour and 5× the hour before.
  return r.lastHour >= 10 && r.lastHour >= 5 * Math.max(1, r.prevHour);
}

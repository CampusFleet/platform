/** Call-style alerts: pure rules (client-safe). See ring.ts. */
export const RING_EVERY_MS = 30_000;
/** Rings after the first one (3 rings in total, about one minute). */
export const RING_REPEATS = 2;
/** Tags that may ring: one SOS or one trip's roll call. */
export const isRingTag = (tag: unknown): tag is string => typeof tag === "string" && /^(sos|rollcall)-[A-Za-z0-9_-]{1,80}$/.test(tag);
/** Who to ring again: not acked and, when known, still waiting for an answer. */
export function remainingRingTargets(ids: string[], acked: Set<string>, stillWaiting: Set<string> | null): string[] {
  return ids.filter((id) => !acked.has(id) && (!stillWaiting || stillWaiting.has(id)));
}
/** Call-like vibration (ms): three long buzzes, a pause, repeated. Android Chrome only; iPhones ignore it. */
export const RING_VIBRATE = [700, 300, 700, 300, 700, 1200, 700, 300, 700, 300, 700];

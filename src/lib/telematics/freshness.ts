/**
 * How fresh a bus position is (client-safe; tests in src/test/gps-freshness.test.ts).
 * live: last fix ≤ 2 min ago (normal reporting). weak: 2–10 min (tunnel, hills, recorder reconnecting).
 * offline: > 10 min or unknown time. Maps keep showing the last position, coloured by this.
 */
export type GpsFreshness = "live" | "weak" | "offline";
export const GPS_LIVE_MAX_S = 120;
export const GPS_WEAK_MAX_S = 600;

export function gpsFreshness(ageSeconds: number | null | undefined): GpsFreshness {
  if (ageSeconds == null || !Number.isFinite(ageSeconds) || ageSeconds < 0) return "offline";
  if (ageSeconds <= GPS_LIVE_MAX_S) return "live";
  if (ageSeconds <= GPS_WEAK_MAX_S) return "weak";
  return "offline";
}

/** "just now", "4 min ago", "2 h ago", "3 days ago". */
export function ageText(ageSeconds: number | null | undefined): string {
  if (ageSeconds == null || !Number.isFinite(ageSeconds)) return "time not known";
  if (ageSeconds < 60) return "just now";
  const m = Math.round(ageSeconds / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** Label for a tooltip or list: "GPS live", "Weak GPS · last 4 min ago", "Offline · last seen 2 h ago". */
export function freshnessLabel(ageSeconds: number | null | undefined): string {
  const f = gpsFreshness(ageSeconds);
  if (f === "live") return "GPS live";
  if (f === "weak") return `Weak GPS · last ${ageText(ageSeconds)}`;
  return `Offline · last seen ${ageText(ageSeconds)}`;
}

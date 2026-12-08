/** Time and value formatting for the audit viewer. Client-safe. Times are shown in IST. */

const ABSOLUTE = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
});

/** "10 Dec 2026, 9:05:12 am IST". */
export function formatIst(iso: string | null | undefined): string {
  if (!iso) return "Time not recorded";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Time not recorded";
  return `${ABSOLUTE.format(d)} IST`;
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", else the IST date. */
export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "Time not recorded";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "Time not recorded";
  const s = Math.round((now - t) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return formatIst(iso).replace(/, .*$/, "");
}

/** Pretty JSON for the before/after panel. Values are already redacted when written. */
export function prettyValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** "student_reservations" → "Student reservations". */
export function entityLabel(entity: string | null | undefined): string {
  if (!entity) return "";
  const words = entity.replace(/[_\-.]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

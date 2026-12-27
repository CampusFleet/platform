import type { TrustKind, TrustSettings } from "@/lib/trust/settings";
import type { TrustBand } from "@/lib/trust/score";

/** Plain-word labels of the student trust screens (docs/STUDENT_TRUST.md "Screens"). Pure; safe in the browser. */

export const KIND_LABELS: Record<TrustKind, string> = {
  RFID_REPEAT_TAP: "Card tapped again on the same trip",
  WRONG_BUS: "Boarded a different bus than booked",
  FAKE_GPS: "Fake GPS location",
  DOOR_CODE_FAR: "Door screen code scanned away from the bus",
  ID_MISMATCH: "ID card did not match (conductor)",
  FACE_SPOOF: "Photo or screen shown to Face ID",
};

/**
 * Browser copy of TRUST_KINDS / DEFAULT_TRUST_SETTINGS / TRUST_LIMITS: src/lib/trust/settings.ts also holds the
 * server cache code (Redis, database), so client components must not import its values. src/test/trust-views.test.tsx
 * checks that both copies stay equal.
 */
export const CLIENT_TRUST_KINDS = ["RFID_REPEAT_TAP", "WRONG_BUS", "FAKE_GPS", "DOOR_CODE_FAR", "ID_MISMATCH", "FACE_SPOOF"] as const satisfies readonly TrustKind[];
export const CLIENT_DEFAULT_TRUST_SETTINGS: TrustSettings = {
  windowDays: 90,
  watchBelow: 80,
  contactBelow: 50,
  points: { RFID_REPEAT_TAP: 5, WRONG_BUS: 5, FAKE_GPS: 15, DOOR_CODE_FAR: 15, ID_MISMATCH: 20, FACE_SPOOF: 25 },
};
export const CLIENT_TRUST_LIMITS = { windowDays: { min: 7, max: 365 }, points: { min: 0, max: 100 }, threshold: { max: 100 } } as const;

export const kindLabel = (kind: string) => KIND_LABELS[kind as TrustKind] ?? "Boarding incident";

export const BAND_LABELS: Record<TrustBand, string> = { good: "Good", watch: "Watch", contact: "Contact" };
export const BAND_TONES: Record<TrustBand, "green" | "amber" | "red"> = { good: "green", watch: "amber", contact: "red" };
export const BAND_BAR: Record<TrustBand, string> = { good: "bg-success", watch: "bg-warning", contact: "bg-danger" };

export const REVIEW_LABELS: Record<string, string> = {
  OPEN: "Not reviewed",
  CHECKED: "Seen by the conductor",
  EXCUSED: "Excused, points given back",
  CONFIRMED: "Confirmed after a call",
};
export const reviewLabel = (s: string) => REVIEW_LABELS[s] ?? s;

const IST = "Asia/Kolkata";

/** "7:42" (IST, 24-hour clock without a leading zero). Empty for a missing or bad time. */
export function clock(iso: unknown): string {
  const t = typeof iso === "string" ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: IST, hour: "numeric", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(t));
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const m = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${h}:${m}`;
}

/** "12 Feb, 7:44" (IST). */
export function dayAndClock(iso: unknown): string {
  const t = typeof iso === "string" ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: IST, day: "numeric", month: "short" }).format(new Date(t));
  return `${day}, ${clock(iso)}`;
}

/** "350 m" / "2.1 km". */
export function distanceText(m: number): string {
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

/** One line of facts from an incident's details, e.g. "First tap 7:42 · Again 7:44", "Scanned 2.1 km from the bus". */
export function detailsText(details: Record<string, unknown> | null | undefined): string {
  const d = details || {};
  const parts: string[] = [];
  const first = clock(d.firstTapAt);
  const again = clock(d.tapAt);
  if (first && again) parts.push(`First tap ${first} · Again ${again}`);
  else if (again) parts.push(`Tap ${again}`);
  const dist = Number(d.distanceM);
  if (d.distanceM != null && Number.isFinite(dist) && dist >= 0) parts.push(`Scanned ${distanceText(dist)} from the bus`);
  if (typeof d.bookedBusNumber === "string" || typeof d.bookedBusNumber === "number") parts.push(`Booked on Bus ${d.bookedBusNumber}`);
  if (typeof d.seatNumber === "string" || typeof d.seatNumber === "number") parts.push(`Seat ${d.seatNumber}`);
  return parts.join(" · ");
}

/** Characters a tel: link may carry. Null when nothing dialable is left. */
export function telHref(phone: string | null | undefined): string | null {
  const p = (phone || "").replace(/[^\d+]/g, "");
  return p.replace(/\D/g, "").length >= 6 ? `tel:${p}` : null;
}

export interface TrustRowLike {
  band: TrustBand;
  fullName: string | null;
  studentIdCode: string | null;
  phone: string | null;
}

/** Band filter and search (name, student ID, phone), the same rule as GET /api/trust/students. */
export function filterTrustRows<T extends TrustRowLike>(rows: T[], band: TrustBand | "all", q: string): T[] {
  const s = q.trim().toLowerCase();
  return rows.filter(
    (r) => (band === "all" || r.band === band) && (!s || [r.fullName, r.studentIdCode, r.phone].some((v) => (v || "").toLowerCase().includes(s)))
  );
}

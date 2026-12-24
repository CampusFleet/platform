import { z } from "zod";
import { formatRupees } from "./fare";

/**
 * Per-trip zone fares (pure, client-safe). The price of one ride (one direction) is the per-trip fare of the
 * student's stop zone (students.zone_id → transit_zones.per_trip_fare_paise), the same zone that sets the
 * semester pass. Every stop in a zone costs the same, whichever bus. No fare set = pay per trip is not offered
 * to students in that zone; there is never a default price. SQL: ride_fare() in 20270129_zone_trip_fare_pricing.sql.
 */

export const MAX_TRIP_FARE_RUPEES = 10_000;

/** API input: null (not set) or rupees > 0 and ≤ ₹10,000 that still round to at least 1 paisa. */
export const perTripFareRupees = z
  .number({ invalid_type_error: "Enter the per-trip fare in rupees, or leave it empty." })
  .finite()
  .refine((v) => v > 0 && Math.round(v * 100) >= 1, { message: "The per-trip fare must be more than ₹0." })
  .refine((v) => v <= MAX_TRIP_FARE_RUPEES, { message: `The per-trip fare can be at most ₹${MAX_TRIP_FARE_RUPEES.toLocaleString("en-IN")}.` })
  .nullable();

/** Rupees from the API → paise for transit_zones.per_trip_fare_paise (null stays null). */
export function tripFareRupeesToPaise(rupees: number | null): number | null {
  return rupees == null ? null : Math.round(rupees * 100);
}

export interface ZoneFareSource {
  perTripFarePaise?: number | null;
  isActive?: boolean | null;
}

/** The fare of one ride in a zone, in paise. Null when the zone is missing, switched off or has no fare. */
export function zoneTripFarePaise(zone: ZoneFareSource | null | undefined): number | null {
  if (!zone || zone.isActive === false) return null;
  const p = zone.perTripFarePaise;
  if (p == null || !Number.isFinite(p) || p <= 0) return null;
  return Math.round(p);
}

/** The fare for a student: the zone of their stop (students.zone_id). A student who moves to a stop in another zone pays that zone's fare. */
export function studentTripFarePaise(student: { zoneId: string | null | undefined }, zones: (ZoneFareSource & { id: string })[]): number | null {
  if (!student.zoneId) return null;
  return zoneTripFarePaise(zones.find((z) => z.id === student.zoneId));
}

/** May a campus turn pay per trip on? Only when at least one active zone of the campus has a fare. */
export function campusHasZoneFare(zones: (ZoneFareSource & { campusId?: string | null })[], campusId: string): boolean {
  return zones.some((z) => z.campusId === campusId && zoneTripFarePaise(z) != null);
}

/** Text for a zone's fare on admin screens: "₹40" or "Not set". */
export function zoneFareText(perTripFarePaise: number | null | undefined): string {
  return perTripFarePaise != null && perTripFarePaise > 0 ? formatRupees(perTripFarePaise) : "Not set";
}

/** Student plan label: "₹40 per trip (Zone B)". Null when the fare is not set. */
export function perTripFareLabel(farePaise: number | null | undefined, zoneName: string | null | undefined): string | null {
  if (farePaise == null || farePaise <= 0) return null;
  return `${formatRupees(farePaise)} per trip${zoneName ? ` (${zoneName})` : ""}`;
}

/** Admin form text → rupees for the API. Empty = not set (null). */
export function parseTripFareField(text: string): { ok: true; rupees: number | null } | { ok: false; error: string } {
  const t = text.trim();
  if (t === "") return { ok: true, rupees: null };
  const parsed = perTripFareRupees.safeParse(Number(t));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message || "Invalid per-trip fare." };
  return { ok: true, rupees: parsed.data };
}

/** Paise from the API → form text ("" when not set). */
export function tripFareFieldFromPaise(paise: number | null | undefined): string {
  return paise != null && paise > 0 ? String(paise / 100) : "";
}

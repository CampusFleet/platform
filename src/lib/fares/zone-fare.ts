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

export type PerTripBlock = "CAMPUS_OFF" | "ZONE_NO_FARE" | null;

/**
 * Is pay per trip open to this student? Their campus allows it (fare_settings.per_trip_enabled) AND their zone
 * has a per-trip fare (zone active). Same rule as SQL student_pays_per_trip (20270129).
 */
export function perTripAvailability(campusAllows: boolean, zone: ZoneFareSource | null | undefined): { perTripEnabled: boolean; farePaise: number | null; blocked: PerTripBlock } {
  const farePaise = zoneTripFarePaise(zone);
  if (!campusAllows) return { perTripEnabled: false, farePaise, blocked: "CAMPUS_OFF" };
  if (farePaise == null) return { perTripEnabled: false, farePaise: null, blocked: "ZONE_NO_FARE" };
  return { perTripEnabled: true, farePaise, blocked: null };
}

/** Message when a student cannot choose pay per trip. */
export function perTripBlockedMessage(blocked: PerTripBlock, zoneName: string | null | undefined): string | null {
  if (blocked === "CAMPUS_OFF") return "Pay per trip is not offered on your campus.";
  if (blocked === "ZONE_NO_FARE") {
    return `Pay per trip is not available for ${zoneName ? zoneName : "your zone"} yet: the transport office has not set a per-trip fare. Choose the semester pass or contact the transport office.`;
  }
  return null;
}

import { z } from "zod";
import { perTripFareRupees, tripFareRupeesToPaise } from "@/lib/fares/zone-fare";

/**
 * Shared pieces of /api/zones and /api/zones/[id]: the response shape of a zone and the per-trip fare input.
 * Server and tests only (no database access here).
 */
export interface ZoneResponse {
  id: string;
  campusId: string | null;
  campusName?: string;
  campusCode?: string;
  code: string | null;
  name: string | null;
  corridorDescription: string;
  semesterFee: number;
  installmentsAllowed: number;
  /** Per-trip fare in paise; null = not set (pay per trip not offered in this zone). */
  perTripFarePaise: number | null;
  /** Same fare in rupees (what the form sends back); null = not set. */
  perTripFareRupees: number | null;
  isActive: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

/** A transit_zones row (with `campuses(name, code)`) → API zone. */
export function mapZoneRow(z: any): ZoneResponse {
  const paise = z.per_trip_fare_paise != null && Number(z.per_trip_fare_paise) > 0 ? Number(z.per_trip_fare_paise) : null;
  return {
    id: z.id,
    campusId: z.campus_id ?? null,
    campusName: z.campuses?.name || undefined,
    campusCode: z.campuses?.code || undefined,
    code: z.code,
    name: z.name,
    corridorDescription: z.corridor_description || "",
    semesterFee: Number(z.semester_fee) || 0,
    installmentsAllowed: Number(z.installments_allowed) || 1,
    perTripFarePaise: paise,
    perTripFareRupees: paise == null ? null : paise / 100,
    isActive: z.is_active ?? true,
    createdAt: z.created_at ?? null,
    updatedAt: z.updated_at ?? null,
  };
}

const FareBody = z.object({ perTripFareRupees: perTripFareRupees.optional() });

/**
 * The per-trip fare from a POST / PATCH body. `paise` undefined = not sent (leave as is), null = clear (not set).
 */
export function parseZoneFare(body: unknown): { ok: true; paise: number | null | undefined } | { ok: false; error: string } {
  const parsed = FareBody.safeParse(body && typeof body === "object" ? body : {});
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message || "Invalid per-trip fare." };
  const v = parsed.data.perTripFareRupees;
  return { ok: true, paise: v === undefined ? undefined : tripFareRupeesToPaise(v) };
}

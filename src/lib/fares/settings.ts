import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { getCampusScope } from "@/lib/security/campus-scope";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { computeRouteStopDistances } from "./stop-distances";
import { isSafeId } from "@/lib/security/safe-id";
import { campusHasZoneFare } from "./zone-fare";

/**
 * Fares and plans per campus (server-only; Fees and payments → "Fares and plans", fares plan F2).
 * Table fare_settings (migration 20261220_fares_wallet.sql): which ways to pay a campus offers. No row = semester
 * pass only, as before. The price of one ride is the per-trip fare of the student's zone
 * (transit_zones.per_trip_fare_paise, migrations 20270128 / 20270129), edited through PATCH /api/zones/[id].
 * fare_settings.base_fare_paise / per_km_paise / min_fare_paise / round_to_paise are deprecated (kept, unused).
 * Transport admins read and change only their own campuses; every save is in the audit log.
 */
const db = supabaseAdmin as any; // fare_settings / per_trip_fare_paise are not in database.types until regenerated

type Session = { userId: string; role: string; fullName?: string | null; email?: string | null };

export interface FareSettingsRow {
  campusId: string;
  subscriptionEnabled: boolean;
  perTripEnabled: boolean;
  updatedAt: string | null;
  /** false = no row yet (semester pass only). */
  saved: boolean;
}
export interface FareZone {
  id: string;
  code: string | null;
  name: string | null;
  isActive: boolean;
  /** Per-trip fare (one ride) in paise; null = not set. */
  perTripFarePaise: number | null;
}
export interface FaresData {
  /** false = migration 20261220 not applied yet. */
  ready: boolean;
  campuses: { id: string; name: string }[];
  settings: Record<string, FareSettingsRow>;
  /** Zones of each campus with their per-trip fare (active first, then by code). */
  zones: Record<string, FareZone[]>;
  /** Deprecated: always {} (stop distances no longer price rides). Kept so app builds before Jan 2027 do not crash. */
  routes: Record<string, never[]>;
}

const DEFAULT_ROW = (campusId: string): FareSettingsRow => ({
  campusId,
  subscriptionEnabled: true,
  perTripEnabled: false,
  updatedAt: null,
  saved: false,
});

async function myCampuses(session: Session) {
  const [scope, { data }] = await Promise.all([getCampusScope(session), supabaseAdmin.from("campuses").select("id, name").order("name")]);
  return (data || []).filter((c) => scope.all || scope.campusIds.includes(c.id)).map((c) => ({ id: c.id, name: c.name || "Campus" }));
}

/** transit_zones rows → FareZone (select("*"): before migration 20270128 the fare column is missing = not set). */
export function toFareZone(z: any): FareZone & { campusId: string | null } {
  const paise = z.per_trip_fare_paise != null && Number(z.per_trip_fare_paise) > 0 ? Number(z.per_trip_fare_paise) : null;
  return { id: z.id, campusId: z.campus_id ?? null, code: z.code ?? null, name: z.name ?? null, isActive: z.is_active !== false, perTripFarePaise: paise };
}

async function campusZones(ids: string[]): Promise<(FareZone & { campusId: string | null })[]> {
  if (!ids.length) return [];
  const { data, error } = await db.from("transit_zones").select("*").in("campus_id", ids);
  if (error) throw new Error(error.message);
  return ((data || []) as any[]).map(toFareZone);
}

export async function getFares(session: Session): Promise<FaresData> {
  const campuses = await myCampuses(session);
  const ids = campuses.map((c) => c.id).filter(isSafeId);
  const out: FaresData = { ready: true, campuses, settings: {}, zones: {}, routes: {} };
  for (const id of ids) {
    out.settings[id] = DEFAULT_ROW(id);
    out.zones[id] = [];
  }
  if (!ids.length) return out;

  const { data: rows, error } = await db.from("fare_settings").select("campus_id, subscription_enabled, per_trip_enabled, updated_at").in("campus_id", ids);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return { ...out, ready: false };
    throw new Error(error.message);
  }
  for (const r of rows || []) {
    out.settings[r.campus_id] = {
      campusId: r.campus_id,
      subscriptionEnabled: Boolean(r.subscription_enabled),
      perTripEnabled: Boolean(r.per_trip_enabled),
      updatedAt: r.updated_at ?? null,
      saved: true,
    };
  }
  const zones = await campusZones(ids);
  zones.sort((a, b) => Number(b.isActive) - Number(a.isActive) || String(a.code || a.name || "").localeCompare(String(b.code || b.name || "")));
  for (const { campusId, ...z } of zones) if (campusId && out.zones[campusId]) out.zones[campusId].push(z);
  return out;
}

export const fareInput = z
  .object({
    campusId: z.string().min(1).max(64),
    subscriptionEnabled: z.boolean(),
    perTripEnabled: z.boolean(),
  })
  .refine((v) => v.subscriptionEnabled || v.perTripEnabled, { message: "Keep at least one way to pay on: semester pass or per trip." });

export const NO_ZONE_FARE_ERROR = "Set a per-trip fare for at least one active zone of this campus before turning pay per trip on.";

/** Server rule for a save: pay per trip needs at least one active zone of the campus with a per-trip fare. */
export function checkFareSave(input: z.infer<typeof fareInput>, zones: (FareZone & { campusId: string | null })[]): string | null {
  if (input.perTripEnabled && !campusHasZoneFare(zones, input.campusId)) return NO_ZONE_FARE_ERROR;
  return null;
}

export async function saveFares(session: Session, input: z.infer<typeof fareInput>): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const mine = await myCampuses(session);
  if (!mine.some((c) => c.id === input.campusId)) return { ok: false, status: 403, error: "That campus is not one of yours." };
  if (input.perTripEnabled) {
    let zones: (FareZone & { campusId: string | null })[];
    try {
      zones = await campusZones([input.campusId]);
    } catch (e) {
      console.error("[fares] zones:", (e as Error).message);
      return { ok: false, status: 500, error: "Could not check the zone fares." };
    }
    const refused = checkFareSave(input, zones);
    if (refused) return { ok: false, status: 409, error: refused };
  }
  const row = {
    campus_id: input.campusId,
    subscription_enabled: input.subscriptionEnabled,
    per_trip_enabled: input.perTripEnabled,
    updated_at: new Date().toISOString(),
    updated_by: session.userId,
  };
  const { data: before } = await db.from("fare_settings").select("*").eq("campus_id", input.campusId).maybeSingle();
  const { error } = await db.from("fare_settings").upsert(row, { onConflict: "campus_id" });
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return { ok: false, status: 503, error: "Fares need the 20261220 database update. Ask a super admin to run it." };
    console.error("[fares] save:", error.message);
    return { ok: false, status: 500, error: "Could not save the fares." };
  }
  await writeAudit(actorFromSession(session), { action: "FARE_SETTINGS_SET", entity: "Campus", entityId: input.campusId, oldValue: before ?? null, newValue: row });
  return { ok: true };
}

/**
 * Works out the road distance of every stop on the campus's routes again (Google / OSRM road data).
 * No longer used by the Fares screen (distances do not price rides since 20270129); kept for POST
 * /api/transport-admin/fares { action: "RECALC" } from older app builds. Distances stay in route_stops for history.
 */
export async function recalcDistances(session: Session, campusId: string) {
  const mine = await myCampuses(session);
  if (!isSafeId(campusId) || !mine.some((c) => c.id === campusId)) return { ok: false as const, status: 403, error: "That campus is not one of yours." };
  const { data: routes } = await supabaseAdmin
    .from("routes")
    .select("id, name, is_active")
    .or(`campus_id.eq.${campusId},destination_campus_id.eq.${campusId},origin_campus_id.eq.${campusId}`);
  const active = (routes || []).filter((r: any) => r.is_active !== false);
  let done = 0;
  const failed: string[] = [];
  for (const r of active as any[]) {
    const res = await computeRouteStopDistances(r.id);
    if (res.ok) done++;
    else failed.push(`${r.name || "Route"}: ${res.error}`);
  }
  await writeAudit(actorFromSession(session), { action: "FARE_DISTANCES_RECALCULATED", entity: "Campus", entityId: campusId, newValue: { routes: active.length, done, failed } });
  return { ok: true as const, done, failed };
}

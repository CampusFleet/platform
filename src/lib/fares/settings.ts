import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { getCampusScope } from "@/lib/security/campus-scope";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { computeRouteStopDistances } from "./stop-distances";
import { isSafeId } from "@/lib/security/safe-id";

/**
 * Fares and plans per campus (server-only; Fees and payments → "Fares and plans", fares plan F2).
 * Table fare_settings (migration 20261220_fares_wallet.sql). No row = semester pass only, as before.
 * Transport admins read and change only their own campuses; every save is in the audit log.
 */
const db = supabaseAdmin as any; // fare_settings / distance_to_campus_m are not in database.types until regenerated

type Session = { userId: string; role: string; fullName?: string | null; email?: string | null };

export interface FareSettingsRow {
  campusId: string;
  subscriptionEnabled: boolean;
  perTripEnabled: boolean;
  basePaise: number;
  perKmPaise: number;
  minPaise: number;
  roundToPaise: number;
  updatedAt: string | null;
  /** false = no row yet (semester pass only). */
  saved: boolean;
}
export interface FareStop {
  stopId: string;
  name: string;
  order: number;
  /** Road distance to campus along the route; null = not worked out yet. */
  meters: number | null;
}
export interface FareRoute {
  id: string;
  name: string;
  stops: FareStop[];
}
export interface FaresData {
  /** false = migration 20261220 not applied yet. */
  ready: boolean;
  campuses: { id: string; name: string }[];
  settings: Record<string, FareSettingsRow>;
  routes: Record<string, FareRoute[]>;
}

const DEFAULT_ROW = (campusId: string): FareSettingsRow => ({
  campusId,
  subscriptionEnabled: true,
  perTripEnabled: false,
  basePaise: 0,
  perKmPaise: 0,
  minPaise: 0,
  roundToPaise: 500,
  updatedAt: null,
  saved: false,
});

async function myCampuses(session: Session) {
  const [scope, { data }] = await Promise.all([getCampusScope(session), supabaseAdmin.from("campuses").select("id, name").order("name")]);
  return (data || []).filter((c) => scope.all || scope.campusIds.includes(c.id)).map((c) => ({ id: c.id, name: c.name || "Campus" }));
}

export async function getFares(session: Session): Promise<FaresData> {
  const campuses = await myCampuses(session);
  const ids = campuses.map((c) => c.id).filter(isSafeId); // interpolated into a PostgREST .or() filter
  const out: FaresData = { ready: true, campuses, settings: {}, routes: {} };
  for (const id of ids) out.settings[id] = DEFAULT_ROW(id);
  if (!ids.length) return out;

  const { data: rows, error } = await db.from("fare_settings").select("*").in("campus_id", ids);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return { ...out, ready: false };
    throw new Error(error.message);
  }
  for (const r of rows || []) {
    out.settings[r.campus_id] = {
      campusId: r.campus_id,
      subscriptionEnabled: Boolean(r.subscription_enabled),
      perTripEnabled: Boolean(r.per_trip_enabled),
      basePaise: Number(r.base_fare_paise) || 0,
      perKmPaise: Number(r.per_km_paise) || 0,
      minPaise: Number(r.min_fare_paise) || 0,
      roundToPaise: Number(r.round_to_paise) || 500,
      updatedAt: r.updated_at ?? null,
      saved: true,
    };
  }

  // Stops per route of each campus, with their distance to campus (the fare preview).
  const { data: routes } = await supabaseAdmin
    .from("routes")
    .select("id, name, campus_id, origin_campus_id, destination_campus_id, is_active")
    .or(`campus_id.in.(${ids.join(",")}),destination_campus_id.in.(${ids.join(",")}),origin_campus_id.in.(${ids.join(",")})`);
  const active = (routes || []).filter((r: any) => r.is_active !== false);
  if (active.length) {
    const { data: rs } = await db
      .from("route_stops")
      .select("route_id, stop_id, stop_order, distance_to_campus_m, stops(name)")
      .in("route_id", active.map((r: any) => r.id))
      .order("stop_order");
    for (const r of active as any[]) {
      const campusId = [r.campus_id, r.destination_campus_id, r.origin_campus_id].find((c) => c && ids.includes(c));
      if (!campusId) continue;
      const stops: FareStop[] = (rs || [])
        .filter((x: any) => x.route_id === r.id)
        .map((x: any) => ({ stopId: x.stop_id, name: x.stops?.name || "Stop", order: x.stop_order, meters: x.distance_to_campus_m ?? null }));
      (out.routes[campusId] ||= []).push({ id: r.id, name: r.name || "Route", stops });
    }
  }
  return out;
}

const rupees = z.number().min(0).max(100_000);
export const fareInput = z
  .object({
    campusId: z.string().min(1).max(64),
    subscriptionEnabled: z.boolean(),
    perTripEnabled: z.boolean(),
    baseRupees: rupees,
    perKmRupees: z.number().min(0).max(1_000),
    minRupees: rupees,
    roundToRupees: z.number().min(1).max(100),
  })
  .refine((v) => v.subscriptionEnabled || v.perTripEnabled, { message: "Keep at least one way to pay on: semester pass or per trip." })
  .refine((v) => !v.perTripEnabled || v.perKmRupees > 0 || v.baseRupees > 0 || v.minRupees > 0, { message: "Set a fare before turning per trip on." });

const toPaise = (r: number) => Math.round(r * 100);

export async function saveFares(session: Session, input: z.infer<typeof fareInput>): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const mine = await myCampuses(session);
  if (!mine.some((c) => c.id === input.campusId)) return { ok: false, status: 403, error: "That campus is not one of yours." };
  const row = {
    campus_id: input.campusId,
    subscription_enabled: input.subscriptionEnabled,
    per_trip_enabled: input.perTripEnabled,
    base_fare_paise: toPaise(input.baseRupees),
    per_km_paise: toPaise(input.perKmRupees),
    min_fare_paise: toPaise(input.minRupees),
    round_to_paise: toPaise(input.roundToRupees),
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

/** Works out the road distance of every stop on the campus's routes again (Google / OSRM road data). */
export async function recalcDistances(session: Session, campusId: string) {
  const data = await getFares(session);
  if (!data.campuses.some((c) => c.id === campusId)) return { ok: false as const, status: 403, error: "That campus is not one of yours." };
  const routes = data.routes[campusId] || [];
  let done = 0;
  const failed: string[] = [];
  for (const r of routes) {
    const res = await computeRouteStopDistances(r.id);
    if (res.ok) done++;
    else failed.push(`${r.name}: ${res.error}`);
  }
  await writeAudit(actorFromSession(session), { action: "FARE_DISTANCES_RECALCULATED", entity: "Campus", entityId: campusId, newValue: { routes: routes.length, done, failed } });
  return { ok: true as const, done, failed };
}

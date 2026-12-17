import { z } from "zod";
import { db } from "@/lib/supabaseClient";
import { isSafeId } from "@/lib/security/safe-id";
import { AdminError, deleteRoute, routeInput, saveRoute } from "@/lib/admin/fleet";
import { mapCampusRow, mapRouteRows, mapStopRows } from "@/lib/transport-admin-data";
import type { Campus, Route, Stop, TransitZone } from "@/lib/types";

type Actor = { userId: string; role: string; name: string | null; email: string | null };

export interface SuperAdminInterCampusRoutesData {
  campuses: Campus[];
  routes: Route[];
  stops: Stop[];
  transitZones: TransitZone[];
}

export const superAdminRouteInput = routeInput
  .extend({
    originCampusId: z.string().trim().min(1, "Choose an origin campus.").max(128).refine(isSafeId, "Invalid origin campus id."),
    destinationCampusId: z.string().trim().min(1, "Choose a destination campus.").max(128).refine(isSafeId, "Invalid destination campus id."),
  })
  .refine((d) => d.originCampusId !== d.destinationCampusId, {
    message: "Origin campus and destination campus must be different.",
    path: ["destinationCampusId"],
  });

/**
 * Loads all campuses, stops, active fare zones, and INTER_CAMPUS routes for /super-admin/routes (server-only).
 */
export async function loadSuperAdminInterCampusRoutesData(): Promise<SuperAdminInterCampusRoutesData> {
  const [campusesRes, routesRes, stopsRes, zonesRes] = await Promise.all([
    db.from("campuses").select("*").order("name", { ascending: true }),
    db.from("routes").select("*").eq("route_kind", "INTER_CAMPUS").order("name", { ascending: true }),
    db.from("stops").select("*").order("name", { ascending: true }),
    db.from("transit_zones").select("*").order("created_at", { ascending: true }),
  ]);

  for (const r of [campusesRes, routesRes, stopsRes, zonesRes]) {
    if (r.error) throw new Error(r.error.message || "Failed to load inter-campus route data.");
  }

  const dbCampuses = campusesRes.data || [];
  const dbRoutes = routesRes.data || [];
  const routeIds = dbRoutes.map((r: any) => r.id).filter(Boolean);

  const routeStopsRes = routeIds.length
    ? await db.from("route_stops").select("*").in("route_id", routeIds).order("stop_order", { ascending: true })
    : { data: [], error: null };
  if (routeStopsRes.error) throw new Error(routeStopsRes.error.message || "Failed to load route stops.");

  const campuses = dbCampuses.map(mapCampusRow);
  const campusNameMap = new Map<string, string>(campuses.map((c) => [c.id, c.name]));
  const stops = mapStopRows(stopsRes.data || [], campusNameMap);
  const stopMap = new Map<string, Stop>(stops.map((s) => [s.id, s]));
  const routes = mapRouteRows(dbRoutes, routeStopsRes.data || [], stopMap);
  const transitZones: TransitZone[] = (zonesRes.data || []).map((z: any) => ({
    id: z.id,
    code: z.code,
    name: z.name,
    corridorDescription: z.corridor_description || "",
    semesterFee: Number(z.semester_fee) || 0,
    installmentsAllowed: Number(z.installments_allowed) || 3,
    campusId: z.campus_id || "",
    isActive: z.is_active ?? true,
    createdAt: z.created_at,
    updatedAt: z.updated_at,
  }));

  return { campuses, routes, stops, transitZones };
}

export async function saveSuperAdminInterCampusRoute(input: z.infer<typeof superAdminRouteInput>, actor: Actor) {
  const { data: campusRows, error: campusErr } = await db
    .from("campuses")
    .select("id")
    .in("id", [input.originCampusId, input.destinationCampusId]);
  if (campusErr) throw new AdminError("Could not verify campuses.", 500);
  const foundIds = new Set((campusRows || []).map((c: any) => String(c.id)));
  if (!foundIds.has(input.originCampusId) || !foundIds.has(input.destinationCampusId)) {
    throw new AdminError("Selected origin or destination campus does not exist.", 400);
  }

  if (input.id) {
    const { data: existing, error: exErr } = await db
      .from("routes")
      .select("id, route_kind")
      .eq("id", input.id)
      .maybeSingle();
    if (exErr) throw new AdminError("Could not verify existing route.", 500);
    if (!existing) throw new AdminError("Route not found.", 404);
    if ((existing as { route_kind?: string | null }).route_kind !== "INTER_CAMPUS") {
      throw new AdminError("Only inter-campus routes can be edited here.", 403);
    }
  }

  const allowedCampuses = new Set([input.originCampusId, input.destinationCampusId]);
  if (input.newStops?.some((ns) => ns.campusId && !allowedCampuses.has(ns.campusId))) {
    throw new AdminError("New stops must belong to the origin or destination campus.", 400);
  }
  if (input.stopUpdates?.some((su) => su.campusId && !allowedCampuses.has(su.campusId))) {
    throw new AdminError("Stop updates must belong to the origin or destination campus.", 400);
  }

  return saveRoute(
    {
      ...input,
      routeKind: "INTER_CAMPUS",
      campusId: input.originCampusId,
      originCampusId: input.originCampusId,
      destinationCampusId: input.destinationCampusId,
      restZoneId: null,
    },
    actor
  );
}

export async function deleteSuperAdminInterCampusRoute(id: string, actor: Actor) {
  const { data: existing, error } = await db.from("routes").select("id, route_kind").eq("id", id).maybeSingle();
  if (error) throw new AdminError("Could not verify route.", 500);
  if (!existing) throw new AdminError("Route not found.", 404);
  if ((existing as { route_kind?: string | null }).route_kind !== "INTER_CAMPUS") {
    throw new AdminError("Only inter-campus routes can be deleted here.", 403);
  }
  return deleteRoute(id, actor);
}

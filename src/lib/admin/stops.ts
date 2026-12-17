import { z } from "zod";
import { db } from "@/lib/supabaseClient";
import { cacheDel } from "@/lib/redis";
import { CLIENT_STATE_MASTER_KEY } from "@/lib/client-state-data";
import { writeAudit, type AuditActor } from "@/lib/audit/log";
import type { Database } from "@/lib/database.types";
import { createStopId } from "@/lib/id";
import { isSafeId } from "@/lib/security/safe-id";
import { scopeAllows, type CampusScope } from "@/lib/security/campus-scope";
import { getTodayIST } from "@/lib/trip-resolver";

export type StopServiceError = Error & { status: number };

export function stopError(message: string, status = 400): StopServiceError {
  return Object.assign(new Error(message), { status });
}

export function isStopServiceError(err: unknown): err is StopServiceError {
  return err instanceof Error && typeof (err as Partial<StopServiceError>).status === "number";
}

type Actor = Omit<AuditActor, "userId"> & { userId: string };

const anyDb = db as any;

const coordFinite = (min: number, max: number, label: string) =>
  z.coerce.number().finite(`${label} must be a number.`).min(min).max(max);

export const stopCreateObject = z.object({
  id: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid stop id.").optional(),
  name: z.string().trim().min(2, "Stop name is required.").max(120),
  code: z.string().trim().max(40).optional().nullable(),
  latitude: coordFinite(-90, 90, "Latitude"),
  longitude: coordFinite(-180, 180, "Longitude"),
  landmark: z.string().trim().max(200).optional().nullable(),
  geofenceRadiusMeters: z.coerce.number().int().min(20).max(1000).optional().nullable(),
  campusId: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid campus id.").optional().nullable(),
  zoneId: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid zone id.").optional().nullable(),
  zoneCode: z.string().trim().max(50).optional().nullable(),
  isBusMergeStop: z.boolean().optional(),
});

export const stopCreateSchema = stopCreateObject.refine(
  (d) => !(d.latitude === 0 && d.longitude === 0),
  { message: "Stop coordinates cannot be 0, 0.", path: ["latitude"] }
);

export const stopUpdateObject = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  code: z.string().trim().min(1).max(40).optional(),
  latitude: coordFinite(-90, 90, "Latitude").optional(),
  longitude: coordFinite(-180, 180, "Longitude").optional(),
  landmark: z.string().trim().max(200).optional().nullable(),
  geofenceRadiusMeters: z.coerce.number().int().min(20).max(1000).optional().nullable(),
  campusId: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid campus id.").optional().nullable(),
  zoneId: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid zone id.").optional().nullable(),
  zoneCode: z.string().trim().max(50).optional().nullable(),
  isBusMergeStop: z.boolean().optional(),
});

export const stopUpdateSchema = stopUpdateObject.refine(
  (d) => !(d.latitude !== undefined && d.longitude !== undefined && d.latitude === 0 && d.longitude === 0),
  { message: "Stop coordinates cannot be 0, 0.", path: ["latitude"] }
);

export function formatStopRow(s: Record<string, any>) {
  return {
    id: String(s.id),
    name: String(s.name || ""),
    code: String(s.code || ""),
    latitude: Number(s.latitude),
    longitude: Number(s.longitude),
    landmark: s.landmark || "",
    geofenceRadiusMeters: Number(s.geofence_radius || 80),
    campusId: String(s.campus_id || ""),
    campus: String(s.campus_id || ""),
    zoneId: s.zone_id ? String(s.zone_id) : undefined,
    zoneCode: s.zone_code ? String(s.zone_code) : undefined,
    isBusMergeStop: Boolean(s.is_bus_merge_stop),
    createdAt: s.created_at || undefined,
  };
}

export async function bustStopAndRouteCaches(): Promise<void> {
  await Promise.all([
    cacheDel("onboarding:pickup-catalog:v1"),
    cacheDel(CLIENT_STATE_MASTER_KEY),
    cacheDel("fleet:areas:v1"),
  ]).catch(() => {});
}

export async function resolveCampusZone(
  campusId: string | null | undefined,
  zoneId: string | null | undefined,
  zoneCode: string | null | undefined
): Promise<{ zoneId: string | null; zoneCode: string | null }> {
  const cleanZoneId = zoneId?.trim() || null;
  const cleanZoneCode = zoneCode?.trim().toUpperCase() || null;

  if (cleanZoneId) {
    const { data: tz, error } = await db
      .from("transit_zones")
      .select("id, code, campus_id")
      .eq("id", cleanZoneId)
      .maybeSingle();
    if (error || !tz) throw stopError("Selected fare zone does not exist.", 400);
    if (campusId && tz.campus_id && tz.campus_id !== campusId) {
      throw stopError("Selected fare zone belongs to a different campus.", 403);
    }
    return { zoneId: tz.id, zoneCode: tz.code || cleanZoneCode };
  }

  if (cleanZoneCode && campusId) {
    const { data: list } = await db
      .from("transit_zones")
      .select("id, code")
      .eq("campus_id", campusId);
    const matched = (list || []).find((z) => (z.code || "").toUpperCase() === cleanZoneCode);
    if (matched) {
      return { zoneId: matched.id, zoneCode: matched.code };
    }
  }

  return { zoneId: null, zoneCode: cleanZoneCode };
}

export async function syncGlobalMergePoint(
  stopId: string,
  stopName: string,
  stopCode: string,
  isBusMergeStop: boolean
): Promise<void> {
  if (isBusMergeStop) {
    const sanitized = (stopCode || stopId).toUpperCase().replace(/[^A-Z0-9_-]/g, "") || stopId.slice(-8).toUpperCase();
    const mergeCode = `MP-${sanitized}`;
    const { error } = await db.from("bus_merge_points").upsert(
      {
        stop_id: stopId,
        route_id: null,
        name: `${stopName} Merge Junction`,
        code: mergeCode,
        description: `Designated bus consolidation junction at ${stopName}`,
        is_active: true,
      },
      { onConflict: "code" }
    );
    if (error) throw stopError("Could not update merge point registry.", 500);
  } else {
    const { error } = await anyDb
      .from("bus_merge_points")
      .update({ is_active: false })
      .eq("stop_id", stopId)
      .is("route_id", null);
    if (error) throw stopError("Could not deactivate merge point.", 500);
  }
}

export async function listScopedStops(scope: CampusScope) {
  if (!scope.all && scope.campusIds.length === 0) return [];
  let query = db.from("stops").select("*").order("name", { ascending: true });
  if (!scope.all) query = query.in("campus_id", scope.campusIds);
  const { data, error } = await query;
  if (error) throw stopError("Could not load stops.", 500);
  return (data || []).map((s) => formatStopRow(s as Record<string, any>));
}

export async function createScopedStop(
  rawInput: z.infer<typeof stopCreateSchema>,
  scope: CampusScope,
  actor: Actor
) {
  let targetCampusId = rawInput.campusId ?? null;
  if (!scope.all) {
    if (!targetCampusId) {
      targetCampusId = scope.campusIds[0] ?? null;
    }
    if (!targetCampusId || !scopeAllows(scope, targetCampusId)) {
      throw stopError("You cannot create a stop on that campus.", 403);
    }
  }
  if (!targetCampusId) {
    throw stopError("Campus is required when creating a stop.", 400);
  }

  const { data: campusRow } = await db.from("campuses").select("id").eq("id", targetCampusId).maybeSingle();
  if (!campusRow) throw stopError("Selected campus does not exist.", 400);

  const stopId = rawInput.id && !rawInput.id.startsWith("studio-stop-") ? rawInput.id : createStopId();
  const stopCode = (rawInput.code?.trim() || `${rawInput.name.slice(0, 3).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`).toUpperCase();
  const zone = await resolveCampusZone(targetCampusId, rawInput.zoneId, rawInput.zoneCode);
  const isMerge = Boolean(rawInput.isBusMergeStop);

  const { data: stop, error } = await db
    .from("stops")
    .insert({
      id: stopId,
      name: rawInput.name.trim(),
      code: stopCode,
      latitude: rawInput.latitude,
      longitude: rawInput.longitude,
      landmark: rawInput.landmark ? rawInput.landmark.trim() : null,
      geofence_radius: rawInput.geofenceRadiusMeters ?? 80,
      campus_id: targetCampusId,
      zone_id: zone.zoneId,
      zone_code: zone.zoneCode,
      is_bus_merge_stop: isMerge,
    })
    .select("*")
    .single();

  if (error || !stop) {
    if (error?.code === "23505") throw stopError("A stop with that id or code already exists.", 409);
    throw stopError("Could not create stop.", 500);
  }

  await syncGlobalMergePoint(stopId, stop.name || rawInput.name, stop.code || stopCode, isMerge);

  await writeAudit(actor, {
    action: "CREATE_STOP",
    entity: "Stop",
    entityId: stopId,
    reason: `Created station ${stop.name} (Merge Stop: ${isMerge ? "YES" : "NO"})`,
    newValue: stop,
  });

  await bustStopAndRouteCaches();
  return formatStopRow(stop as Record<string, any>);
}

export async function updateScopedStop(
  stopId: string,
  rawUpdates: z.infer<typeof stopUpdateSchema>,
  scope: CampusScope,
  actor: Actor
) {
  if (!isSafeId(stopId)) throw stopError("Invalid stop id.", 400);

  const { data: existing, error: fetchErr } = await db.from("stops").select("*").eq("id", stopId).maybeSingle();
  if (fetchErr || !existing) throw stopError("Stop not found.", 404);
  if (!scopeAllows(scope, existing.campus_id)) throw stopError("You do not have access to this stop's campus.", 403);

  const targetCampusId = rawUpdates.campusId ?? existing.campus_id ?? null;
  if (!scope.all && !scopeAllows(scope, targetCampusId)) {
    throw stopError("Cannot move a stop to a campus outside your scope.", 403);
  }

  const updates: Database["public"]["Tables"]["stops"]["Update"] = {};
  if (rawUpdates.name !== undefined) updates.name = rawUpdates.name.trim();
  if (rawUpdates.code !== undefined) updates.code = rawUpdates.code.trim().toUpperCase();
  if (rawUpdates.latitude !== undefined) updates.latitude = rawUpdates.latitude;
  if (rawUpdates.longitude !== undefined) updates.longitude = rawUpdates.longitude;
  if (rawUpdates.landmark !== undefined) updates.landmark = rawUpdates.landmark ? rawUpdates.landmark.trim() : null;
  if (rawUpdates.geofenceRadiusMeters !== undefined) updates.geofence_radius = rawUpdates.geofenceRadiusMeters ?? 80;
  if (rawUpdates.campusId !== undefined) updates.campus_id = targetCampusId;
  if (rawUpdates.isBusMergeStop !== undefined) updates.is_bus_merge_stop = Boolean(rawUpdates.isBusMergeStop);

  if (rawUpdates.zoneId !== undefined || rawUpdates.zoneCode !== undefined) {
    const zone = await resolveCampusZone(targetCampusId, rawUpdates.zoneId, rawUpdates.zoneCode);
    if (rawUpdates.zoneId !== undefined || zone.zoneId !== null) updates.zone_id = zone.zoneId;
    if (rawUpdates.zoneCode !== undefined || zone.zoneCode !== null) updates.zone_code = zone.zoneCode;
  }

  const { data: updated, error: updateErr } = await db
    .from("stops")
    .update(updates)
    .eq("id", stopId)
    .select("*")
    .single();
  if (updateErr || !updated) throw stopError("Could not update stop.", 500);

  if (rawUpdates.isBusMergeStop !== undefined) {
    await syncGlobalMergePoint(stopId, updated.name || "", updated.code || stopId, Boolean(updated.is_bus_merge_stop));
  }

  await writeAudit(actor, {
    action: "UPDATE_STOP",
    entity: "Stop",
    entityId: stopId,
    reason: `Updated stop ${updated.name} (Merge Stop: ${updated.is_bus_merge_stop ? "ON" : "OFF"})`,
    newValue: updated,
  });

  await bustStopAndRouteCaches();
  return formatStopRow(updated as Record<string, any>);
}

export async function deleteScopedStop(stopId: string, scope: CampusScope, actor: Actor) {
  if (!isSafeId(stopId)) throw stopError("Invalid stop id.", 400);

  const { data: existing, error: fetchErr } = await db
    .from("stops")
    .select("id, name, campus_id")
    .eq("id", stopId)
    .maybeSingle();
  if (fetchErr || !existing) throw stopError("Stop not found.", 404);
  if (!scopeAllows(scope, existing.campus_id)) throw stopError("You do not have access to this stop's campus.", 403);

  const todayIST = getTodayIST();
  const [routesRes, studentsRes, studentResRes, teacherResRes] = await Promise.all([
    db.from("route_stops").select("route_id").eq("stop_id", stopId),
    db
      .from("students")
      .select("id", { count: "exact", head: true })
      .or(`primary_stop_id.eq.${stopId},auto_assigned_stop_id.eq.${stopId}`),
    db
      .from("bus_reservations")
      .select("id", { count: "exact", head: true })
      .eq("boarding_stop_id", stopId)
      .neq("status", "CANCELLED")
      .gte("reservation_date", todayIST),
    db
      .from("teacher_reservations")
      .select("id", { count: "exact", head: true })
      .eq("boarding_stop_id", stopId)
      .neq("status", "CANCELLED")
      .gte("reservation_date", todayIST),
  ]);

  const routeCount = new Set((routesRes.data || []).map((r) => r.route_id).filter(Boolean)).size;
  const studentCount = studentsRes.count || 0;
  const reservationCount = (studentResRes.count || 0) + (teacherResRes.count || 0);

  const blockers: string[] = [];
  if (routeCount > 0) blockers.push(`${routeCount} ${routeCount === 1 ? "route" : "routes"}`);
  if (studentCount > 0) blockers.push(`${studentCount} ${studentCount === 1 ? "student" : "students"}`);
  if (reservationCount > 0) blockers.push(`${reservationCount} upcoming ${reservationCount === 1 ? "booking" : "bookings"}`);

  if (blockers.length > 0) {
    throw stopError(
      `Cannot delete "${existing.name}" while it is assigned to ${blockers.join(", ")}. Remove it from corridors and reassign commuters first.`,
      409
    );
  }

  await db.from("bus_merge_points").delete().eq("stop_id", stopId);
  const { error: delErr } = await db.from("stops").delete().eq("id", stopId);
  if (delErr) throw stopError("Could not delete stop.", 500);

  await writeAudit(actor, {
    action: "DELETE_STOP",
    entity: "Stop",
    entityId: stopId,
    reason: `Deleted stop ${existing.name || stopId}`,
  });

  await bustStopAndRouteCaches();
}

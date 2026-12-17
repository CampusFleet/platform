import { z } from "zod";
import { db } from "@/lib/supabaseClient";
import { cacheDel } from "@/lib/redis";
import { writeAudit, type AuditActor } from "@/lib/audit/log";
import { notifyRouteBusChange } from "@/lib/manager/route-change-notify";
import { notifyUsers } from "@/lib/notifications/notify";
import { computeRouteStopDistances, type StopDistanceResult } from "@/lib/fares/stop-distances";
import { createRouteId, createStopId } from "@/lib/id";
import { isSafeId } from "@/lib/security/safe-id";
import { bustStopAndRouteCaches, stopCreateObject, stopUpdateObject } from "./stops";

/**
 * Transport admin writes for buses, routes and special-shift allocations (server-only).
 * Replaces the browser writing these tables through the /api/db proxy. Routes and their stops are
 * saved in one transaction (migration 20261116_admin_routes.sql).
 */

export class AdminError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}
/** The signed-in admin (session). writeAudit fills in name and email from users when they are not passed. */
type Actor = Omit<AuditActor, "userId"> & { userId: string };

const audit = (actor: Actor, action: string, entity: string, id: string, value?: unknown) =>
  writeAudit(actor, { action, entity, entityId: id, newValue: value ?? null });

// Caches built from these tables (pickup options, master catalog, areas, admin state) must not serve stale buses/routes.
const bust = async () => {
  await bustStopAndRouteCaches();
  await Promise.all([
    cacheDel("staff:transport_admin_raw_tables_v4"),
    cacheDel("client-state:admin-extra:v1"),
  ]).catch(() => {});
};

// ── Buses ────────────────────────────────────────────────────────────────
export const busInput = z.object({
  busNumber: z.coerce.number().int().min(1).max(9999),
  registrationNo: z.string().trim().min(2).max(30),
  model: z.string().trim().max(80).optional().nullable(),
  capacity: z.coerce.number().int().min(1).max(120),
  seatLayout: z.string().max(20).optional().nullable(),
  totalRows: z.coerce.number().int().min(1).max(40).optional().nullable(),
  teacherSeatsCount: z.coerce.number().int().min(0).max(20).optional().nullable(),
  status: z.string().trim().min(2).max(20).optional(),
  gpsDeviceId: z.string().trim().max(80).optional().nullable(),
  currentRouteId: z.string().max(128).optional().nullable(),
  /** Set on create only (moving a bus later is super_admin's move_bus_to_campus). */
  campusId: z.string().max(64).optional().nullable(),
});
const busRow = (b: Partial<z.infer<typeof busInput>>) => {
  const r: Record<string, unknown> = {};
  if (b.busNumber !== undefined) r.bus_number = b.busNumber;
  if (b.registrationNo !== undefined) r.registration_no = b.registrationNo;
  if (b.model !== undefined) r.model = b.model;
  if (b.capacity !== undefined) r.capacity = b.capacity;
  if (b.seatLayout !== undefined) r.seat_layout = b.seatLayout;
  if (b.totalRows !== undefined) r.total_rows = b.totalRows;
  if (b.teacherSeatsCount !== undefined) r.teacher_seats_count = b.teacherSeatsCount;
  if (b.status !== undefined) r.status = b.status;
  if (b.gpsDeviceId !== undefined) r.gps_device_id = b.gpsDeviceId || null;
  if (b.currentRouteId !== undefined) r.current_route_id = b.currentRouteId || null;
  return r;
};

export async function createBus(input: z.infer<typeof busInput>, actor: Actor) {
  const row = { ...busRow(input), ...(input.campusId ? { campus_id: input.campusId } : {}) };
  let { data, error } = await db.from("buses").insert(row as any).select("id").single();
  // buses.campus_id arrives with migration 20261217.
  if (error?.code === "42703" && "campus_id" in row) {
    const { campus_id: _c, ...rest } = row as Record<string, unknown>;
    ({ data, error } = await db.from("buses").insert(rest as any).select("id").single());
  }
  if (error) throw new AdminError(error.code === "23505" ? "A bus with that number or registration already exists." : "Could not add the bus.", error.code === "23505" ? 409 : 500);
  if (!data) throw new AdminError("Could not add the bus.", 500);
  await audit(actor, "BUS_CREATED", "Bus", String(data.id), input);
  return { id: data.id as number };
}

export async function updateBus(id: number, input: Partial<z.infer<typeof busInput>>, actor: Actor) {
  const row = busRow(input);
  if (Object.keys(row).length === 0) return;
  const routeChanging = input.currentRouteId !== undefined;
  const oldRoute = routeChanging ? ((await db.from("buses").select("current_route_id").eq("id", id).maybeSingle()).data?.current_route_id ?? null) : null;
  const { error } = await db.from("buses").update(row as any).eq("id", id);
  if (error) throw new AdminError(error.code === "23505" ? "A bus with that number or registration already exists." : "Could not save the bus.", error.code === "23505" ? 409 : 500);
  await audit(actor, "BUS_UPDATED", "Bus", String(id), input);
  await bust();
  const newRoute = input.currentRouteId || null;
  if (routeChanging && oldRoute !== newRoute) await notifyRouteBusChange([oldRoute, newRoute].filter((r): r is string => Boolean(r)));
}

export async function deleteBus(id: number, actor: Actor) {
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const { data: upcoming } = await db.from("trips").select("id").eq("bus_id", id).gte("trip_date", today).neq("status", "CANCELLED").limit(1);
  if (upcoming?.length) throw new AdminError("This bus has runs today or later. Move them to another bus on the Dispatch board first.", 409);
  const { data: past } = await db.from("trips").select("id").eq("bus_id", id).limit(1);
  if (past?.length) {
    // Keep history: retire the bus instead of deleting it.
    await db.from("buses").update({ status: "INACTIVE", current_route_id: null }).eq("id", id);
    await audit(actor, "BUS_RETIRED", "Bus", String(id));
    return { retired: true };
  }
  const { error } = await db.from("buses").delete().eq("id", id);
  if (error) throw new AdminError("Could not delete the bus.", 500);
  await audit(actor, "BUS_DELETED", "Bus", String(id));
  return { deleted: true };
}

// ── Routes ───────────────────────────────────────────────────────────────
export const routeInput = z.object({
  id: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid route id.").optional(),
  code: z.string().trim().max(40).optional().nullable(),
  name: z.string().trim().min(2).max(120),
  description: z.string().max(500).optional().nullable(),
  routeKind: z.enum(["COMMUTER", "INTER_CAMPUS"]).optional(),
  color: z.string().max(20).optional().nullable(),
  totalDistanceKm: z.number().min(0).max(1000).optional().nullable(),
  estimatedDurationMins: z.number().int().min(0).max(1440).optional().nullable(),
  isActive: z.boolean().optional(),
  campusId: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid campus id.").optional().nullable(),
  originCampusId: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid origin campus id.").optional().nullable(),
  destinationCampusId: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid destination campus id.").optional().nullable(),
  restZoneId: z.string().max(128).optional().nullable(),
  stops: z
    .array(z.object({ stopId: z.string().min(1).max(128), stopOrder: z.number().int().optional(), arrivalOffsetMinutes: z.number().int().optional(), bufferTimeMinutes: z.number().int().optional() }))
    .max(200)
    .optional(),
  newStops: z
    .array(
      stopCreateObject
        .extend({ tempId: z.string().trim().min(1).max(128) })
        .refine((d) => !(d.latitude === 0 && d.longitude === 0), { message: "Stop coordinates cannot be 0, 0.", path: ["latitude"] })
    )
    .max(50)
    .optional(),
  stopUpdates: z
    .array(
      stopUpdateObject
        .extend({ id: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid stop id.") })
        .refine((d) => !(d.latitude !== undefined && d.longitude !== undefined && d.latitude === 0 && d.longitude === 0), {
          message: "Stop coordinates cannot be 0, 0.",
          path: ["latitude"],
        })
    )
    .max(100)
    .optional(),
});

export async function saveRoute(input: z.infer<typeof routeInput>, actor: Actor) {
  const id = input.id || createRouteId();
  const route: Record<string, unknown> = {
    id,
    code: input.code ?? null,
    name: input.name,
    description: input.description ?? null,
    route_kind: input.routeKind ?? "COMMUTER",
    color: input.color ?? null,
    is_active: input.isActive ?? null,
    campus_id: input.campusId ?? null,
    origin_campus_id: input.originCampusId ?? null,
    destination_campus_id: input.destinationCampusId ?? null,
  };
  if (input.totalDistanceKm !== undefined) route.total_distance_km = input.totalDistanceKm;
  if (input.estimatedDurationMins !== undefined) route.estimated_duration_mins = input.estimatedDurationMins;
  if (input.restZoneId !== undefined) route.rest_zone_id = input.restZoneId;

  const tempIdMap = new Map<string, string>();
  const newStopsPayload = input.newStops?.length
    ? input.newStops.map((ns) => {
        const realId = createStopId();
        tempIdMap.set(ns.tempId, realId);
        return {
          id: realId,
          name: ns.name.trim(),
          code: (ns.code?.trim() || `${ns.name.slice(0, 3).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`).toUpperCase(),
          latitude: ns.latitude,
          longitude: ns.longitude,
          landmark: ns.landmark ? ns.landmark.trim() : null,
          geofence_radius: ns.geofenceRadiusMeters ?? 80,
          campus_id: ns.campusId ?? input.campusId ?? null,
          zone_id: ns.zoneId ?? null,
          zone_code: ns.zoneCode ? ns.zoneCode.trim().toUpperCase() : null,
          is_bus_merge_stop: Boolean(ns.isBusMergeStop),
        };
      })
    : null;

  const stopUpdatesPayload = input.stopUpdates?.length
    ? input.stopUpdates.map((su) => ({
        id: su.id,
        ...(su.name !== undefined ? { name: su.name.trim() } : {}),
        ...(su.code !== undefined ? { code: su.code.trim().toUpperCase() } : {}),
        ...(su.landmark !== undefined ? { landmark: su.landmark ? su.landmark.trim() : null } : {}),
        ...(su.latitude !== undefined ? { latitude: su.latitude } : {}),
        ...(su.longitude !== undefined ? { longitude: su.longitude } : {}),
        ...(su.zoneId !== undefined ? { zone_id: su.zoneId } : {}),
        ...(su.zoneCode !== undefined ? { zone_code: su.zoneCode ? su.zoneCode.trim().toUpperCase() : null } : {}),
        ...(su.isBusMergeStop !== undefined ? { is_bus_merge_stop: Boolean(su.isBusMergeStop) } : {}),
      }))
    : null;

  const stops = input.stops
    ? input.stops.map((s, i) => {
        const resolvedStopId = tempIdMap.get(s.stopId) ?? s.stopId;
        if (!isSafeId(resolvedStopId) || resolvedStopId.startsWith("studio-stop-")) {
          throw new AdminError(`Draft stop "${resolvedStopId}" could not be saved. Add stop details and try again.`, 400);
        }
        return {
          stop_id: resolvedStopId,
          stop_order: s.stopOrder ?? i + 1,
          arrival_offset_minutes: s.arrivalOffsetMinutes ?? 0,
          buffer_time_minutes: s.bufferTimeMinutes ?? 0,
        };
      })
    : null;

  const { data: raw, error } = await db.rpc("admin_save_route", {
    p_route: route as any,
    p_stops: stops,
    p_actor: actor.userId,
    p_actor_role: actor.role,
    p_new_stops: newStopsPayload,
    p_stop_updates: stopUpdatesPayload,
  });
  if (error) {
    if (error.code === "PGRST202") throw new AdminError("Saving routes needs the 20270117 database update. Ask the admin to run it.", 503);
    if (error.code === "23505") throw new AdminError("A route with that code already exists on this campus.", 409);
    if (error.code === "23503") throw new AdminError("One or more stops or depots on this route no longer exist.", 400);
    console.error("[admin] save route:", error.message);
    throw new AdminError("Could not save the route.", 500);
  }
  const data = raw as { ok?: boolean; status?: number; code?: string; error?: string; id?: string } | null;
  if (!data?.ok) {
    const status = data?.status === 403 || data?.code === "FORBIDDEN" || /only (?:a super admin|the owner)/i.test(data?.error || "") ? 403 : 400;
    throw new AdminError(data?.error || "Could not save the route.", status);
  }
  await bust();
  // Road distance of each stop to campus, for per-trip fares. A failure here does not undo the save.
  let distances: StopDistanceResult | null = null;
  if (stops) distances = await computeRouteStopDistances(data.id as string).catch(() => ({ ok: false as const, error: "Could not work out the stop distances." }));
  return {
    id: data.id as string,
    distances,
    createdStops: Array.from(tempIdMap.entries()).map(([tempId, stopId]) => ({ tempId, id: stopId })),
  };
}

export async function deleteRoute(id: string, actor: Actor) {
  const { data: raw, error } = await db.rpc("admin_delete_route", { p_route_id: id, p_actor: actor.userId, p_actor_role: actor.role });
  if (error) {
    if (error.code === "PGRST202") throw new AdminError("Deleting routes needs the 20261116 database update. Ask the admin to run it.", 503);
    throw new AdminError("Could not delete the route.", 500);
  }
  const data = raw as { ok?: boolean; status?: number; code?: string; error?: string; deleted?: boolean; deactivated?: boolean } | null;
  if (!data?.ok) {
    const status = data?.status === 403 || data?.code === "FORBIDDEN" || /only (?:a super admin|the owner)/i.test(data?.error || "") ? 403 : 409;
    throw new AdminError(data?.error || "Could not delete the route.", status);
  }
  await bust();
  return { deleted: data.deleted, deactivated: data.deactivated };
}

// ── Special-shift allocations (placement drives, events) ─────────────────
export async function allocateSpecial(input: { shiftId: string; studentId: string; tripId?: string | null; notes?: string | null }, actor: Actor) {
  // Between campuses needs super_admin approval (rpc request_special_allocation, migration 20261218).
  const rpc = await (db as any).rpc("request_special_allocation", {
    p_actor: actor.userId,
    p_shift_id: input.shiftId,
    p_student_id: input.studentId,
    p_trip_id: input.tripId ?? null,
    p_notes: input.notes ?? null,
  });
  if (!rpc.error) {
    if (!rpc.data?.ok) throw new AdminError(String(rpc.data?.error || "Could not add the student."), 409);
    if (rpc.data.already) return { already: true };
    if (rpc.data.status === "PENDING") await notifySuperAdminsOfRequest(input.shiftId, input.studentId);
    return { added: rpc.data.status === "APPROVED", pending: rpc.data.status === "PENDING" };
  }
  if (rpc.error.code !== "PGRST202") throw new AdminError("Could not add the student.", 500);
  // Before the migration: add directly, as before.
  const { data: existing } = await db.from("special_shift_allocations").select("id").eq("shift_id", input.shiftId).eq("student_id", input.studentId).maybeSingle();
  if (existing) return { already: true };
  const { error } = await db.from("special_shift_allocations").insert({ shift_id: input.shiftId, student_id: input.studentId, trip_id: input.tripId ?? null, notes: input.notes ?? null, allocated_by: actor.userId });
  if (error) throw new AdminError("Could not add the student.", 500);
  await audit(actor, "SPECIAL_SHIFT_ALLOCATED", "Student", input.studentId, input);
  return { added: true };
}

async function notifySuperAdminsOfRequest(shiftId: string, studentId: string) {
  const [{ data: superAdmins }, { data: shift }, { data: student }] = await Promise.all([
    db.from("users").select("id").eq("role", "super_admin"),
    db.from("shifts").select("name").eq("id", shiftId).maybeSingle(),
    db.from("students").select("full_name").eq("id", studentId).maybeSingle(),
  ]);
  await notifyUsers((superAdmins || []).map((sa) => sa.id), {
    title: "Approval needed: student between campuses",
    message: `${student?.full_name || "A student"} was added to ${shift?.name || "a special shift"} that travels between campuses. Approve or reject it.`,
    type: "SPECIAL_SHIFT_APPROVAL",
    url: "/super-admin/approvals",
  });
}
export async function removeSpecial(shiftId: string, studentId: string, actor: Actor) {
  const { error } = await db.from("special_shift_allocations").delete().eq("shift_id", shiftId).eq("student_id", studentId);
  if (error) throw new AdminError("Could not remove the student.", 500);
  await audit(actor, "SPECIAL_SHIFT_REMOVED", "Student", studentId, { shiftId });
}

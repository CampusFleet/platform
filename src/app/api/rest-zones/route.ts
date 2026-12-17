import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/supabaseClient";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { getCampusScope } from "@/lib/security/campus-scope";
import { isSafeId } from "@/lib/security/safe-id";
import { cacheDel } from "@/lib/redis";
import { actorFromSession, writeAudit } from "@/lib/audit/log";

export const dynamic = "force-dynamic";

const latSchema = z.coerce.number().finite().min(-90).max(90);
const lngSchema = z.coerce.number().finite().min(-180).max(180);
const capacitySchema = z.coerce.number().int().min(1).max(500).optional().nullable();

const createSchema = z.object({
  id: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid depot id.").optional(),
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(1).max(40),
  latitude: latSchema,
  longitude: lngSchema,
  landmark: z.string().trim().max(240).optional(),
  fleetCapacity: capacitySchema,
  operatingHours: z.string().trim().max(120).optional(),
  campusId: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid campus id.").optional().nullable(),
  isActive: z.boolean().optional(),
});

const patchSchema = z.object({
  id: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid depot id."),
  name: z.string().trim().min(2).max(120).optional(),
  code: z.string().trim().min(1).max(40).optional(),
  latitude: latSchema.optional(),
  longitude: lngSchema.optional(),
  landmark: z.string().trim().max(240).optional(),
  fleetCapacity: capacitySchema,
  operatingHours: z.string().trim().max(120).optional(),
  campusId: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid campus id.").optional().nullable(),
  isActive: z.boolean().optional(),
});

function mapRestZoneRow(row: any) {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    landmark: row.landmark || "",
    fleetCapacity: row.fleet_capacity != null ? Number(row.fleet_capacity) : null,
    operatingHours: row.operating_hours || "24/7 Fleet Staging",
    campusId: row.campus_id || "",
    isActive: Boolean(row.is_active ?? true),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const bustAreas = () => cacheDel("fleet:areas:v1").catch(() => {});

/**
 * GET /api/rest-zones?campusId=...
 * Session required. Non-super_admin/developer callers strictly see only their own campus's depots.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Unauthorized." }, { status: 401 });

  try {
    const scope = await getCampusScope(session);
    const campusId = new URL(req.url).searchParams.get("campusId");
    if (campusId && !isSafeId(campusId)) {
      return NextResponse.json({ success: false, error: "Invalid campus id." }, { status: 400 });
    }
    if (!scope.all && campusId && !scope.campusIds.includes(campusId)) {
      return NextResponse.json({ success: true, restZones: [] });
    }

    let query = db.from("rest_zones").select("*").order("created_at", { ascending: true });
    if (campusId) {
      query = query.eq("campus_id", campusId);
    } else if (!scope.all) {
      if (scope.campusIds.length === 0) return NextResponse.json({ success: true, restZones: [] });
      query = query.in("campus_id", scope.campusIds);
    }

    const { data: rows, error } = await query;
    if (error) throw error;

    return NextResponse.json({
      success: true,
      restZones: (rows || []).map(mapRestZoneRow),
    });
  } catch (error: any) {
    console.error("GET /api/rest-zones error:", error?.message || error);
    return NextResponse.json({ success: false, error: "Failed to fetch depots." }, { status: 500 });
  }
}

/**
 * POST /api/rest-zones
 * Creates a campus-scoped overnight depot. Manage roles only; non-super_admin/dev locked to own campus.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }

  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Invalid depot." }, { status: 400 });
  }

  try {
    const scope = await getCampusScope(session);
    const body = parsed.data;
    const campusId = scope.all
      ? body.campusId ?? null
      : body.campusId && scope.campusIds.includes(body.campusId)
        ? body.campusId
        : scope.campusIds[0] ?? null;

    if (!scope.all && body.campusId && !scope.campusIds.includes(body.campusId)) {
      return NextResponse.json({ success: false, error: "That campus is not yours." }, { status: 403 });
    }
    if (!campusId) {
      return NextResponse.json({ success: false, error: "Select a campus for this depot." }, { status: 400 });
    }

    const payload = {
      id: body.id || `depot-${Date.now()}`,
      name: body.name,
      code: body.code.toUpperCase(),
      latitude: body.latitude,
      longitude: body.longitude,
      landmark: body.landmark || "",
      fleet_capacity: body.fleetCapacity ?? null,
      operating_hours: body.operatingHours || "24/7 Fleet Staging",
      campus_id: campusId,
      is_active: body.isActive !== false,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await db.from("rest_zones").insert(payload as any).select("*").single();
    if (error) {
      if (error.code === "23505") {
        return NextResponse.json({ success: false, error: "A depot with that id or code already exists." }, { status: 409 });
      }
      throw error;
    }

    await bustAreas();
    await writeAudit(actorFromSession(session), { action: "REST_ZONE_CREATED", entity: "RestZone", entityId: data.id, newValue: payload });

    return NextResponse.json({ success: true, restZone: mapRestZoneRow(data) });
  } catch (error: any) {
    console.error("POST /api/rest-zones error:", error?.message || error);
    return NextResponse.json({ success: false, error: "Failed to create depot." }, { status: 500 });
  }
}

/**
 * PATCH /api/rest-zones
 * Updates a depot inside the caller's campus scope.
 */
export async function PATCH(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Invalid depot update." }, { status: 400 });
  }

  try {
    const scope = await getCampusScope(session);
    const { id, ...updates } = parsed.data;
    const { data: existing } = await db.from("rest_zones").select("*").eq("id", id).maybeSingle();
    if (!existing) return NextResponse.json({ success: false, error: "Depot not found." }, { status: 404 });
    if (!scope.all && (!existing.campus_id || !scope.campusIds.includes(existing.campus_id))) {
      return NextResponse.json({ success: false, error: "Depot not found." }, { status: 404 });
    }
    if (!scope.all && updates.campusId !== undefined && (!updates.campusId || !scope.campusIds.includes(updates.campusId))) {
      return NextResponse.json({ success: false, error: "That campus is not yours." }, { status: 403 });
    }

    const dbPayload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (updates.name !== undefined) dbPayload.name = updates.name;
    if (updates.code !== undefined) dbPayload.code = updates.code.toUpperCase();
    if (updates.latitude !== undefined) dbPayload.latitude = updates.latitude;
    if (updates.longitude !== undefined) dbPayload.longitude = updates.longitude;
    if (updates.landmark !== undefined) dbPayload.landmark = updates.landmark;
    if (updates.fleetCapacity !== undefined) dbPayload.fleet_capacity = updates.fleetCapacity;
    if (updates.operatingHours !== undefined) dbPayload.operating_hours = updates.operatingHours;
    if (updates.campusId !== undefined) dbPayload.campus_id = updates.campusId;
    if (updates.isActive !== undefined) dbPayload.is_active = updates.isActive;

    const { data, error } = await db.from("rest_zones").update(dbPayload as any).eq("id", id).select("*").single();
    if (error) throw error;

    await bustAreas();
    await writeAudit(actorFromSession(session), {
      action: "REST_ZONE_UPDATED",
      entity: "RestZone",
      entityId: id,
      oldValue: existing,
      newValue: dbPayload,
    });

    return NextResponse.json({ success: true, restZone: mapRestZoneRow(data) });
  } catch (error: any) {
    console.error("PATCH /api/rest-zones error:", error?.message || error);
    return NextResponse.json({ success: false, error: "Failed to update depot." }, { status: 500 });
  }
}

/**
 * DELETE /api/rest-zones?id=...
 * Deletes a depot inside the caller's campus scope.
 */
export async function DELETE(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }

  const id = new URL(req.url).searchParams.get("id");
  if (!isSafeId(id)) {
    return NextResponse.json({ success: false, error: "Invalid depot id." }, { status: 400 });
  }

  try {
    const scope = await getCampusScope(session);
    const { data: existing } = await db.from("rest_zones").select("id, name, campus_id").eq("id", id).maybeSingle();
    if (!existing) return NextResponse.json({ success: false, error: "Depot not found." }, { status: 404 });
    if (!scope.all && (!existing.campus_id || !scope.campusIds.includes(existing.campus_id))) {
      return NextResponse.json({ success: false, error: "Depot not found." }, { status: 404 });
    }

    const { error } = await db.from("rest_zones").delete().eq("id", id);
    if (error) throw error;

    await bustAreas();
    await writeAudit(actorFromSession(session), { action: "REST_ZONE_DELETED", entity: "RestZone", entityId: id, oldValue: existing });

    return NextResponse.json({ success: true, message: "Depot deleted successfully." });
  } catch (error: any) {
    console.error("DELETE /api/rest-zones error:", error?.message || error);
    return NextResponse.json({ success: false, error: "Failed to delete depot." }, { status: 500 });
  }
}

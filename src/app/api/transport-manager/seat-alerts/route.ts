import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { getCampusFleet } from "@/lib/security/campus-scope";
import { supabaseAdmin } from "@/lib/supabaseClient";

export const dynamic = "force-dynamic";

const db = supabaseAdmin as any;

/**
 * GET /api/transport-manager/seat-alerts?status=&kind=&busId=&limit=
 * Returns actionable camera seat-check alerts (unmarked rider, non-human object, camera moved)
 * scoped to the caller's campus. Never exposes raw trip_id/trip_code.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }

  const sp = req.nextUrl.searchParams;
  const status = sp.get("status");
  const kind = sp.get("kind");
  const busIdRaw = sp.get("busId");
  const limit = Math.min(200, Math.max(1, Number(sp.get("limit") || 100) || 100));

  let q = db
    .from("seat_check_alerts")
    .select("id, bus_id, trip_id, channel, alert_kind, seats, object_labels, evidence_blob_key, evidence_purged_at, overlay_boxes, people_count, status, resolution_kind, resolution_notes, resolved_by, resolved_at, detected_at")
    .order("detected_at", { ascending: false })
    .limit(limit);

  if (status && ["OPEN", "ACKNOWLEDGED", "RESOLVED"].includes(status)) q = q.eq("status", status);
  if (kind && ["UNMARKED_RIDER", "NON_HUMAN_OBJECT", "CAMERA_MOVED"].includes(kind)) q = q.eq("alert_kind", kind);
  if (busIdRaw) {
    const busId = Number(busIdRaw);
    if (!Number.isInteger(busId) || busId <= 0) {
      return NextResponse.json({ success: false, error: "Bad bus." }, { status: 400 });
    }
    q = q.eq("bus_id", busId);
  }

  const [fleet, { data, error }] = await Promise.all([getCampusFleet(session), q]);
  if (error) {
    if (error.code === "42P01") {
      return NextResponse.json({ success: true, alerts: [], migrationRequired: true }, { headers: { "cache-control": "no-store" } });
    }
    return NextResponse.json({ success: false, error: "Could not load seat alerts." }, { status: 500 });
  }

  const rows = ((data || []) as any[]).filter((r) => fleet.busOk(Number(r.bus_id)));
  const busIds = Array.from(new Set(rows.map((r) => Number(r.bus_id)).filter((n) => Number.isInteger(n) && n > 0)));
  const tripIds = Array.from(new Set(rows.map((r) => r.trip_id).filter((t): t is string => typeof t === "string" && t.length > 0)));

  const [busesRes, tripsRes] = await Promise.all([
    busIds.length
      ? supabaseAdmin.from("buses").select("id, bus_number, registration_no").in("id", busIds)
      : Promise.resolve({ data: [] as { id: number; bus_number: number | null; registration_no: string | null }[] }),
    tripIds.length
      ? db.from("trips").select("id, routes(name), shifts(name)").in("id", tripIds)
      : Promise.resolve({ data: [] as any[] }),
  ]);

  const busMap = new Map<number, { busNumber: number | null; registrationNo: string | null }>();
  for (const b of busesRes.data || []) {
    busMap.set(Number(b.id), { busNumber: b.bus_number ?? null, registrationNo: b.registration_no ?? null });
  }
  const tripLabelMap = new Map<string, { routeName: string | null; shiftName: string | null }>();
  for (const t of (tripsRes.data || []) as any[]) {
    tripLabelMap.set(String(t.id), {
      routeName: t.routes?.name ?? null,
      shiftName: t.shifts?.name ?? null,
    });
  }

  const alerts = rows.map((r) => {
    const bus = busMap.get(Number(r.bus_id));
    const labels = r.trip_id ? tripLabelMap.get(String(r.trip_id)) : undefined;
    return {
      id: r.id,
      busId: Number(r.bus_id),
      busNumber: bus?.busNumber ?? null,
      registrationNo: bus?.registrationNo ?? null,
      routeName: labels?.routeName ?? null,
      shiftName: labels?.shiftName ?? null,
      channel: r.channel,
      alertKind: r.alert_kind,
      seats: Array.isArray(r.seats) ? r.seats : [],
      objectLabels: r.object_labels ?? null,
      hasEvidence: Boolean(r.evidence_blob_key && !r.evidence_purged_at),
      overlayBoxes: r.overlay_boxes ?? null,
      peopleCount: r.people_count ?? null,
      status: r.status,
      resolutionKind: r.resolution_kind ?? null,
      resolutionNotes: r.resolution_notes ?? null,
      resolvedBy: r.resolved_by ?? null,
      resolvedAt: r.resolved_at ?? null,
      detectedAt: r.detected_at,
    };
  });

  return NextResponse.json({ success: true, alerts }, { headers: { "cache-control": "no-store" } });
}

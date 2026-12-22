import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { busOutsideScope } from "@/lib/security/campus-scope";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { actorFromSession, writeAudit } from "@/lib/audit/log";
import { SeatAlertPatchSchema } from "@/lib/mdvr/seat-check-rules";

export const dynamic = "force-dynamic";

const db = supabaseAdmin as any;

/**
 * PATCH /api/transport-manager/seat-alerts/:id
 * Acknowledge or resolve a seat-check alert (e.g. non-human object, student boarded, false alarm).
 */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) {
    return NextResponse.json({ success: false, error: "Invalid alert ID." }, { status: 400 });
  }

  const parsed = SeatAlertPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid update payload." }, { status: 400 });
  }

  const { data: existing, error: fetchErr } = await db
    .from("seat_check_alerts")
    .select("id, bus_id, status, alert_kind, seats")
    .eq("id", params.id)
    .maybeSingle();
  if (fetchErr || !existing) {
    return NextResponse.json({ success: false, error: "Seat alert not found." }, { status: 404 });
  }

  const outOfScope = await busOutsideScope(session, Number(existing.bus_id));
  if (outOfScope) return outOfScope;

  const isResolved = parsed.data.status === "RESOLVED";
  const patch = {
    status: parsed.data.status,
    resolution_kind: isResolved ? parsed.data.resolutionKind ?? "OTHER" : parsed.data.resolutionKind ?? null,
    resolution_notes: parsed.data.resolutionNotes ?? null,
    resolved_by: isResolved ? session.name || session.userId : null,
    resolved_at: isResolved ? new Date().toISOString() : null,
  };

  const { data: updated, error: updErr } = await db
    .from("seat_check_alerts")
    .update(patch)
    .eq("id", params.id)
    .select("id, status, resolution_kind, resolution_notes, resolved_by, resolved_at")
    .single();
  if (updErr) {
    return NextResponse.json({ success: false, error: "Could not update seat alert." }, { status: 500 });
  }

  await writeAudit(actorFromSession(session), {
    action: isResolved ? "SEAT_ALERT_RESOLVED" : "SEAT_ALERT_UPDATED",
    entity: "SeatCheckAlert",
    entityId: params.id,
    oldValue: { status: existing.status },
    newValue: { status: updated.status, resolutionKind: updated.resolution_kind, seats: existing.seats, alertKind: existing.alert_kind },
  });

  return NextResponse.json({
    success: true,
    alert: {
      id: updated.id,
      status: updated.status,
      resolutionKind: updated.resolution_kind,
      resolutionNotes: updated.resolution_notes,
      resolvedBy: updated.resolved_by,
      resolvedAt: updated.resolved_at,
    },
  });
}

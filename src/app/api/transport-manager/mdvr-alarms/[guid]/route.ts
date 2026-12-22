import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { busOutsideScope } from "@/lib/security/campus-scope";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { actorFromSession, writeAudit } from "@/lib/audit/log";
import { MdvrAlarmPatchSchema } from "@/lib/mdvr/seat-check-rules";

export const dynamic = "force-dynamic";

const db = supabaseAdmin as any;

/**
 * PATCH /api/transport-manager/mdvr-alarms/:guid
 * Acknowledge or resolve a Lagaam recorder alarm.
 */
export async function PATCH(req: NextRequest, { params }: { params: { guid: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }
  const guid = decodeURIComponent(params.guid || "");
  if (!/^[A-Za-z0-9_-]{4,128}$/.test(guid)) {
    return NextResponse.json({ success: false, error: "Invalid alarm ID." }, { status: 400 });
  }

  const parsed = MdvrAlarmPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid update payload." }, { status: 400 });
  }

  const { data: existing, error: fetchErr } = await db
    .from("mdvr_alarms")
    .select("guid, bus_id, alarm_type, status")
    .eq("guid", guid)
    .maybeSingle();
  if (fetchErr || !existing) {
    return NextResponse.json({ success: false, error: "Alarm not found." }, { status: 404 });
  }

  if (existing.bus_id != null) {
    const outOfScope = await busOutsideScope(session, Number(existing.bus_id));
    if (outOfScope) return outOfScope;
  }

  const isResolved = parsed.data.status === "RESOLVED";
  const patch = {
    status: parsed.data.status,
    resolution_kind: isResolved ? parsed.data.resolutionKind ?? "OTHER" : parsed.data.resolutionKind ?? null,
    resolution_notes: parsed.data.resolutionNotes ?? null,
    resolved_by: isResolved ? session.name || session.userId : null,
    resolved_at: isResolved ? new Date().toISOString() : null,
  };

  const { data: updated, error: updErr } = await db
    .from("mdvr_alarms")
    .update(patch)
    .eq("guid", guid)
    .select("guid, status, resolution_kind, resolution_notes, resolved_by, resolved_at")
    .single();
  if (updErr) {
    return NextResponse.json({ success: false, error: "Could not update alarm." }, { status: 500 });
  }

  await writeAudit(actorFromSession(session), {
    action: isResolved ? "MDVR_ALARM_RESOLVED" : "MDVR_ALARM_UPDATED",
    entity: "MdvrAlarm",
    entityId: guid,
    oldValue: { status: existing.status },
    newValue: { status: updated.status, resolutionKind: updated.resolution_kind, alarmType: existing.alarm_type },
  });

  return NextResponse.json({
    success: true,
    alarm: {
      guid: String(updated.guid),
      status: updated.status,
      resolutionKind: updated.resolution_kind,
      resolutionNotes: updated.resolution_notes,
      resolvedBy: updated.resolved_by,
      resolvedAt: updated.resolved_at,
    },
  });
}

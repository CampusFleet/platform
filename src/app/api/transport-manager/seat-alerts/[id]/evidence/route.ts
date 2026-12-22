import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { busOutsideScope } from "@/lib/security/campus-scope";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { readEvidence } from "@/lib/gate/evidence";

export const dynamic = "force-dynamic";

const db = supabaseAdmin as any;

/**
 * GET /api/transport-manager/seat-alerts/:id/evidence
 * Streams the private cabin-camera proof JPEG for a seat-check alert.
 * Manager-only, campus-scoped, and access-logged in biometric_access_log.
 */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return new NextResponse(null, { status: 403 });
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) return new NextResponse(null, { status: 400 });

  const { data: alert } = await db
    .from("seat_check_alerts")
    .select("id, bus_id, evidence_blob_key, evidence_purged_at")
    .eq("id", params.id)
    .maybeSingle();
  if (!alert) return new NextResponse(null, { status: 404 });

  const outOfScope = await busOutsideScope(session, Number(alert.bus_id));
  if (outOfScope) return new NextResponse(null, { status: 404 });

  if (!alert.evidence_blob_key || alert.evidence_purged_at) {
    return new NextResponse(null, { status: 410 });
  }

  await supabaseAdmin.from("biometric_access_log").insert({
    actor_user_id: session.userId,
    actor_role: session.role,
    action: "SEAT_EVIDENCE_VIEWED",
    details: {
      seat_alert_id: alert.id,
      bus_id: Number(alert.bus_id),
      ip: req.headers.get("x-forwarded-for")?.split(",")[0] || null,
    },
  });

  const img = await readEvidence(String(alert.evidence_blob_key)).catch(() => null);
  if (!img) return new NextResponse(null, { status: 410 });
  return new NextResponse(new Uint8Array(img), {
    headers: { "content-type": "image/jpeg", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

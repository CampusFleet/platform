import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { busOutsideScope } from "@/lib/security/campus-scope";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { readEvidence } from "@/lib/gate/evidence";
import { isSafeId } from "@/lib/security/safe-id";

export const dynamic = "force-dynamic";

const db = supabaseAdmin as any;

/**
 * GET /api/transport-manager/face-scans/:id/evidence
 * Streams the private proof JPEG for a verified bus face-camera check-in (att-buscam-*).
 * Manager-only, campus-scoped, access-logged in biometric_access_log.
 */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return new NextResponse(null, { status: 403 });
  const id = decodeURIComponent(params.id || "");
  if (!id.startsWith("att-buscam-") || !isSafeId(id)) return new NextResponse(null, { status: 400 });

  const { data: row } = await db
    .from("attendance_records")
    .select("id, bus_id, student_id, evidence_blob_key, evidence_purged_at")
    .eq("id", id)
    .maybeSingle();
  if (!row) return new NextResponse(null, { status: 404 });

  if (row.bus_id != null) {
    const outOfScope = await busOutsideScope(session, Number(row.bus_id));
    if (outOfScope) return new NextResponse(null, { status: 404 });
  }
  if (!row.evidence_blob_key || row.evidence_purged_at) {
    return new NextResponse(null, { status: 410 });
  }

  await supabaseAdmin.from("biometric_access_log").insert({
    actor_user_id: session.userId,
    actor_role: session.role,
    action: "FACE_SCAN_EVIDENCE_VIEWED",
    subject_student_id: row.student_id ?? null,
    details: {
      attendance_id: row.id,
      bus_id: row.bus_id != null ? Number(row.bus_id) : null,
      ip: req.headers.get("x-forwarded-for")?.split(",")[0] || null,
    },
  });

  const img = await readEvidence(String(row.evidence_blob_key)).catch(() => null);
  if (!img) return new NextResponse(null, { status: 410 });
  return new NextResponse(new Uint8Array(img), {
    headers: { "content-type": "image/jpeg", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

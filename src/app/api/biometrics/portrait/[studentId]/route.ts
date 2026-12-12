import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { readEvidence } from "@/lib/gate/evidence";
import { isSafeId } from "@/lib/security/safe-id";
import { portraitKeyFromUrl } from "@/lib/students/portrait";

export const dynamic = "force-dynamic";

const STAFF = ["admin", "transport_admin", "transport_manager", "driver", "conductor", "teacher"];
const HEADERS = { "cache-control": "private, max-age=300", "x-content-type-options": "nosniff" };

/**
 * GET /api/biometrics/portrait/:studentId?k=<blob key>
 * Official commuter photo from private storage. Visible to the student and to staff who verify riders.
 * Without `k`: the student's current photo (students_full.photo_url). Older rows hold the photo as a base64
 * data URL; cached data sets replace those with this URL (photoRef in lib/students/photo-ref.ts) so the
 * photo is fetched only when shown.
 */
export async function GET(req: NextRequest, { params }: { params: { studentId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session) return new NextResponse(null, { status: 401 });
  const { studentId } = params;
  let key = new URL(req.url).searchParams.get("k") || "";
  if (!isSafeId(studentId) || (key && !key.startsWith(`portraits/${studentId}`))) return new NextResponse(null, { status: 400 });

  if (!STAFF.includes(session.role)) {
    const { data: own } = await supabaseAdmin.from("students").select("id").eq("user_id", session.userId).maybeSingle();
    if (own?.id !== studentId) return new NextResponse(null, { status: 403 });
  }

  if (!key) {
    const { data: row } = await supabaseAdmin.from("students_full").select("photo_url").eq("id", studentId).maybeSingle();
    const url = row?.photo_url || "";
    const inline = url.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
    if (inline) {
      return new NextResponse(new Uint8Array(Buffer.from(inline[2], "base64")), { headers: { "content-type": inline[1], ...HEADERS } });
    }
    key = portraitKeyFromUrl(url) || "";
    if (!key.startsWith(`portraits/${studentId}`)) return new NextResponse(null, { status: 404 });
  }

  const img = await readEvidence(key).catch(() => null);
  if (!img) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Uint8Array(img), { headers: { "content-type": "image/jpeg", ...HEADERS } });
}

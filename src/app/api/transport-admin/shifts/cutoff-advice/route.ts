import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { getCampusScope, scopeAllows } from "@/lib/security/campus-scope";
import { isSafeId } from "@/lib/security/safe-id";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { loadCutoffAdvice } from "@/lib/shifts/cutoff-advice-server";
export const dynamic = "force-dynamic";
/**
 * GET /api/transport-admin/shifts/cutoff-advice?campusId= | ?shiftId=
 * → { recommendedMin, longestDriveMin, depots: [{ id, name, driveMin }] } for the shift form's
 * "Final boarding chart" hint (src/lib/shifts/cutoff-advice.ts). Manage roles, own campuses only.
 * No parameter = the caller's campuses.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const scope = await getCampusScope(session);
  let campusId = req.nextUrl.searchParams.get("campusId");
  const shiftId = req.nextUrl.searchParams.get("shiftId");
  if ((campusId && !isSafeId(campusId)) || (shiftId && !isSafeId(shiftId))) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  if (!campusId && shiftId) {
    const { data: sh } = await supabaseAdmin.from("shifts").select("campus_id").eq("id", shiftId).maybeSingle();
    if (!sh) return NextResponse.json({ success: false, error: "Shift not found." }, { status: 404 });
    campusId = sh.campus_id ?? null;
  }
  if (campusId && !scopeAllows(scope, campusId)) return NextResponse.json({ success: false, error: "That campus is not one of yours." }, { status: 403 });
  const advice = await loadCutoffAdvice(campusId ? [campusId] : scope.all ? null : scope.campusIds);
  return NextResponse.json({ success: true, ...advice }, { headers: { "cache-control": "no-store" } });
}

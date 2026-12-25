import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { campusCodeAccess } from "@/lib/boarding/code-access";
import { campusCheckInsToday } from "@/lib/boarding/self-check-in";
export const dynamic = "force-dynamic";
/**
 * GET /api/transport-manager/campus-check-ins (transport manager) — today's campus-QR check-ins
 * (attendance method CAMPUS_ROLLING_QR) of students of the manager's own campus, newest first.
 * Campus scope: the manager's own campus from getActorCampus (src/lib/security/campus-scope.ts) via campusCodeAccess.
 * → { success, items: [{ name, studentIdCode, busNumber, seatNumber, at }] }. Never trip ids.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const access = await campusCodeAccess(session);
  if (!access.ok) return NextResponse.json({ success: false, error: access.message, message: access.message }, { status: access.status });
  return NextResponse.json({ success: true, items: await campusCheckInsToday(access.value.id) }, { headers: { "Cache-Control": "no-store" } });
}

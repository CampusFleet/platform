import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { boardingOptions, studentFromSession } from "@/lib/boarding/self-check-in";
export const dynamic = "force-dynamic";
/**
 * GET /api/students/boarding-options (student). The bus of the shift now (else the next one today) and which
 * check-in methods apply to it: { success, bus | null, methods: { gps, gpsRadiusM, faceIdOnMyBus, rfid, esp32 },
 * faceIdRequiredAtOnboarding }. Never trip ids.
 */
export async function GET(req: NextRequest) {
  const who = await studentFromSession(await getSessionFromRequest(req));
  if (!who.ok) return NextResponse.json(who.body, { status: who.status });
  return NextResponse.json({ success: true, ...(await boardingOptions(who.student.id)) }, { headers: { "Cache-Control": "no-store" } });
}

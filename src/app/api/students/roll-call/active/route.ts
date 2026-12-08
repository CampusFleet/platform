import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { getOwnStudentId } from "@/lib/security/actor";
import { getStudentActiveRollCall } from "@/lib/boarding/roll-call";

export const dynamic = "force-dynamic";

/** GET /api/students/roll-call/active: the signed-in student's open roll call (bus number, shift, departure time, their answer). No trip ids. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const studentId = await getOwnStudentId(session.userId);
  if (!studentId) return NextResponse.json({ success: true, active: null });
  try {
    return NextResponse.json({ success: true, active: await getStudentActiveRollCall(studentId) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[roll-call] active:", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not load the roll call." }, { status: 500 });
  }
}

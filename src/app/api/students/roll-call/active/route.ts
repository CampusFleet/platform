import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { getOwnStudentId } from "@/lib/security/actor";
import { cacheGet, cacheSet } from "@/lib/redis";
import { getStudentActiveRollCall } from "@/lib/boarding/roll-call";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

async function getOwnStudentIdCached(userId: string): Promise<string | null> {
  const key = `rollcall:student-id:${userId}`;
  const cached = await Promise.resolve(cacheGet<{ studentId: string | null }>(key)).catch(() => null);
  if (cached && typeof cached === "object" && "studentId" in cached) return cached.studentId;
  const studentId = await getOwnStudentId(userId);
  await Promise.resolve(cacheSet(key, { studentId }, studentId ? 300 : 15)).catch(() => false);
  return studentId;
}

/** GET /api/students/roll-call/active: the signed-in student's open roll call (bus number, shift, departure time, their answer). No trip ids. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const studentId = await getOwnStudentIdCached(session.userId);
  if (!studentId) return NextResponse.json({ success: true, active: null }, { headers: NO_STORE });
  try {
    return NextResponse.json({ success: true, active: await getStudentActiveRollCall(studentId) }, { headers: NO_STORE });
  } catch (e) {
    console.error("[roll-call] active:", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not load the roll call." }, { status: 500 });
  }
}

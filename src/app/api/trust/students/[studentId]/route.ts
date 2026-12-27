import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { canReadTrust, trustStudentDetail } from "@/lib/trust/staff";

export const dynamic = "force-dynamic";
const NO_STORE = { "cache-control": "no-store" } as const;

/** GET → { student: TrustStudentRow, flags, settings } (docs/STUDENT_TRUST.md). 404 for a student of another campus. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ studentId: string }> }) {
  const session = await getSessionFromRequest(req);
  if (!session || !canReadTrust(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403, headers: NO_STORE });
  const { studentId } = await params;
  try {
    const r = await trustStudentDetail(session, studentId);
    if (!r.ok) return NextResponse.json({ success: false, code: r.code, error: r.error }, { status: r.status, headers: NO_STORE });
    return NextResponse.json({ student: r.student, flags: r.flags, settings: r.settings }, { headers: NO_STORE });
  } catch (err) {
    console.error("[trust/student] failed:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not load this student. Try again." }, { status: 500, headers: NO_STORE });
  }
}

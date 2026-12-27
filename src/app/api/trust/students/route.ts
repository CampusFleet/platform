import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { canReadTrust, listQuery, listTrustStudents } from "@/lib/trust/staff";

export const dynamic = "force-dynamic";
const NO_STORE = { "cache-control": "no-store" } as const;

/**
 * GET ?band=good|watch|contact&q=&campusId= → { settings, students: TrustStudentRow[] }, lowest score first
 * (docs/STUDENT_TRUST.md). Transport manager / admin: own campus; super admin: every campus or ?campusId=.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !canReadTrust(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403, headers: NO_STORE });
  const sp = req.nextUrl.searchParams;
  const parsed = listQuery.safeParse({ band: sp.get("band") || undefined, q: sp.get("q") || undefined, campusId: sp.get("campusId") || undefined });
  if (!parsed.success) return NextResponse.json({ success: false, code: "BAD_REQUEST", error: "Unknown filter." }, { status: 400, headers: NO_STORE });
  try {
    const r = await listTrustStudents(session, parsed.data);
    if (!r.ok) return NextResponse.json({ success: false, code: r.code, error: r.error }, { status: r.status, headers: NO_STORE });
    return NextResponse.json({ settings: r.settings, students: r.students }, { headers: NO_STORE });
  } catch (err) {
    console.error("[trust/students] failed:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not load the student list. Try again." }, { status: 500, headers: NO_STORE });
  }
}

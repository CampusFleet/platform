import { NextRequest, NextResponse } from "next/server";
import { actorFromSession } from "@/lib/audit/log";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { isSafeId } from "@/lib/security/safe-id";
import { studentOutsideScope } from "@/lib/security/campus-scope";
import { StudentAccessSchema, setStudentTransportAccess } from "@/lib/users/admin-actions";

export const dynamic = "force-dynamic";

/** PATCH /api/transport-admin/students/:studentId/access { suspended, reason? } (managers). */
export async function PATCH(req: NextRequest, { params }: { params: { studentId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  if (!isSafeId(params.studentId)) return NextResponse.json({ success: false, error: "Bad student id." }, { status: 400 });
  const outOfScope = await studentOutsideScope(session, params.studentId);
  if (outOfScope) return outOfScope;
  const parsed = StudentAccessSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Send { suspended: true|false }." }, { status: 400 });
  const r = await setStudentTransportAccess(actorFromSession(session), params.studentId, parsed.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, suspended: r.value.suspended });
}

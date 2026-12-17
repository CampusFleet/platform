import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { ALL_ROLES } from "@/lib/security/roles";
import { changeUserRoleAndCampus } from "@/lib/security/campus-scope";

export const dynamic = "force-dynamic";

const body = z.object({
  userId: z.string().min(1).max(128),
  role: z.enum(ALL_ROLES),
  // Used only by super_admin when promoting to admin; ignored for admin / transport_admin (DB stamps actor's campus).
  campusId: z.string().trim().max(64).optional().nullable(),
});

/**
 * POST /api/admin/update-role { userId, role, campusId? }
 * Atomically updates role + single campus and writes the audit log inside Postgres
 * (rpc change_user_role_and_campus). Live actor role and campus come from DB, never the JWT cookie.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });

  const result = await changeUserRoleAndCampus(
    session.userId,
    parsed.data.userId,
    parsed.data.role,
    parsed.data.campusId ?? null
  );
  if (!result.ok) {
    return NextResponse.json({ success: false, code: result.code, error: result.error }, { status: result.status });
  }
  return NextResponse.json({
    success: true,
    userId: result.userId,
    role: result.role,
    campusId: result.campusId,
    campusName: result.campusName,
  });
}

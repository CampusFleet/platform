import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { currentRoleOf } from "@/lib/admin/user-directory";
import { setUserCampus } from "@/lib/security/campus-scope";

export const dynamic = "force-dynamic";

const Body = z.object({
  userId: z.string().min(1).max(128),
  campusId: z.string().trim().max(64).nullable(),
});

/**
 * POST /api/super-admin/user-campus { userId, campusId }
 * Super-admin-only: assigns an administrator's single campus or transfers an existing user to another campus.
 * Live super_admin role is verified inside Postgres by rpc set_user_campus.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const role = await currentRoleOf(session.userId, session.role);
  if (role !== "super_admin") return NextResponse.json({ success: false, error: "Only a super admin can assign or transfer campuses." }, { status: 403 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });

  const r = await setUserCampus(session.userId, parsed.data.userId, parsed.data.campusId || null);
  if (!r.ok) return NextResponse.json({ success: false, code: r.code, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, userId: r.userId, campusId: r.campusId, campusName: r.campusName });
}

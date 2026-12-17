import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { currentRoleOf } from "@/lib/admin/user-directory";
import { InviteUserSchema, inviteUser } from "@/lib/users/admin-actions";

export const dynamic = "force-dynamic";

/** POST /api/transport-admin/users: pre-register an account by email (super_admin, admin, transport admin). */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  // Verify the live DB role rather than trusting a possibly stale JWT cookie.
  const role = await currentRoleOf(session.userId, session.role);
  if (!["super_admin", "admin", "transport_admin"].includes(role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }
  const parsed = InviteUserSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Invalid request." }, { status: 400 });
  }
  const r = await inviteUser({ userId: session.userId, email: session.email, role }, parsed.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, user: r.value }, { status: 201 });
}

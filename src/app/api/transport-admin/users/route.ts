import { NextRequest, NextResponse } from "next/server";
import { actorFromSession } from "@/lib/audit/log";
import { getSessionFromRequest } from "@/lib/jwt";
import { InviteUserSchema, inviteUser } from "@/lib/users/admin-actions";

export const dynamic = "force-dynamic";

/** POST /api/transport-admin/users: pre-register an account by email (admin, transport admin). */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !["owner", "admin", "transport_admin"].includes(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }
  const parsed = InviteUserSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Invalid request." }, { status: 400 });
  }
  const r = await inviteUser(actorFromSession(session), parsed.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, user: r.value }, { status: 201 });
}

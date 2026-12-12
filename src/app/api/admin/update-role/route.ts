import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { getSessionFromRequest } from "@/lib/jwt";
import { ALL_ROLES, canChangeRole, ROLE_LABELS, type AppRole } from "@/lib/security/roles";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { currentRoleOf } from "@/lib/admin/user-directory";

export const dynamic = "force-dynamic";

const body = z.object({ userId: z.string().min(1).max(128), role: z.enum(ALL_ROLES) });

/**
 * POST /api/admin/update-role { userId, role }
 * Changes another person's role. Who may give which role is decided by canChangeRole (src/lib/security/roles.ts):
 * nobody changes their own role, and nobody gives or removes a role above what they may grant
 * (only the owner can make an Administrator, Owner or Developer).
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const { userId, role } = parsed.data;

  const { data: target } = await supabaseAdmin.from("users").select("id, email, full_name, role").eq("id", userId).maybeSingle();
  if (!target) return NextResponse.json({ success: false, error: "User not found." }, { status: 404 });

  // The stored role, not the cookie's: a role changed since sign-in (made owner, or demoted) applies at once.
  const actorRole = await currentRoleOf(session.userId, session.role);
  const allowed = canChangeRole({ userId: session.userId, role: actorRole }, { userId: target.id, currentRole: target.role }, role);
  if (!allowed.ok) return NextResponse.json({ success: false, error: allowed.reason }, { status: 403 });

  const { error } = await supabaseAdmin.from("users").update({ role }).eq("id", target.id);
  if (error) {
    // 23514: the users_role_check constraint does not know the new role yet (migration 20261215).
    const msg = error.code === "23514" ? "This role needs the 20261215 database update. Ask the owner to run it." : "Could not change the role.";
    console.error("[update-role]", error.code || error.message);
    return NextResponse.json({ success: false, error: msg }, { status: error.code === "23514" ? 503 : 500 });
  }
  try {
    const { setCachedUserRole } = await import("@/lib/redis");
    await setCachedUserRole(target.id, role);
  } catch {
    /* role cache refreshes on its own */
  }
  await writeAudit(actorFromSession(session), {
    action: "USER_ROLE_CHANGED",
    entity: "User",
    entityId: target.id,
    oldValue: { role: target.role },
    newValue: { role },
    reason: `Role set to ${ROLE_LABELS[role as AppRole]}`,
  });
  return NextResponse.json({ success: true, userId: target.id, role });
}

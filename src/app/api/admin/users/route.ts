import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { currentRoleOf, listDirectoryContext } from "@/lib/admin/user-directory";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/users
 * People for Accounts and roles, limited to the caller's campus (super_admin, admin, transport admin).
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 403 });

    // Stored role (the cookie keeps the role it was issued with), then the caller's campus.
    const role = await currentRoleOf(session.userId, session.role);
    if (!["super_admin", "admin", "transport_admin"].includes(role)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }
    const ctx = await listDirectoryContext({ userId: session.userId, role });
    return NextResponse.json(ctx, {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    });
  } catch (e: any) {
    console.error("Error in GET /api/admin/users:", e);
    return NextResponse.json({ error: e.message || "Failed to fetch users" }, { status: 500 });
  }
}

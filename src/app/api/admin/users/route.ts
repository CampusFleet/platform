import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { currentRoleOf, listDirectoryUsers } from "@/lib/admin/user-directory";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/users
 * People for Accounts and roles, limited to the caller's campuses (owner, admin, transport admin).
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    // Portals with an Accounts page: owner, admin, transport admin.
    const isAllowed = session && ["owner", "admin", "transport_admin"].includes(session.role);
    if (!isAllowed) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    // Stored role (the cookie keeps the role it was issued with), then the caller's campuses.
    const role = await currentRoleOf(session!.userId, session!.role);
    const users = await listDirectoryUsers({ userId: session!.userId, role });
    return NextResponse.json(
      { users },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (e: any) {
    console.error("Error in GET /api/admin/users:", e);
    return NextResponse.json({ error: e.message || "Failed to fetch users" }, { status: 500 });
  }
}

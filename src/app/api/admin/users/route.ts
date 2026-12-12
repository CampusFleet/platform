import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { isAdminRole } from "@/lib/security/roles";
import { campusesByUser, getCampusScope } from "@/lib/security/campus-scope";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/users
 * Returns all registered users for the admin/RBAC panel.
 * Requires admin or transport_manager role.
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    const isAllowed = session && (
      isAdminRole(session.role) ||
      session.role === "transport_admin" ||
      session.role === "transport_manager"
    );
    if (!isAllowed) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const { data: dbUsers, error } = await supabaseAdmin
      .from("users")
      .select("id, full_name, email, role, phone, campus_id, provider, created_at")
      .order("created_at", { ascending: false });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // People of the caller's campuses (assigned or by users.campus_id); people with no campus yet stay visible.
    const scope = await getCampusScope(session!);
    const assigned = scope.all ? new Map<string, string[]>() : await campusesByUser((dbUsers || []).map((u: any) => u.id));
    const inScope = (u: any) => {
      if (scope.all) return true;
      const a = assigned.get(u.id);
      if (a?.length) return a.some((c) => scope.campusIds.includes(c));
      return !u.campus_id || scope.campusIds.includes(u.campus_id);
    };
    const users = (dbUsers || []).filter(inScope).map((u: any) => ({
      id: u.id,
      fullName: u.full_name || "User",
      email: u.email || "",
      role: u.role || "student",
      phone: u.phone || undefined,
      campusId: u.campus_id || undefined,
      provider: u.provider || "Institutional SSO",
      createdAt: u.created_at || new Date().toISOString(),
    }));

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

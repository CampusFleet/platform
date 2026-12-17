import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest, signToken, createSessionCookie } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/session
 * Returns the current user session from the JWT cookie, or 401 if not authenticated.
 * Also cross-checks the role against the DB — if an admin has changed the user's role,
 * the JWT is re-issued with the new role so the user is redirected to the correct portal
 * on the very next page load/refresh (no re-login required).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);

  if (!session) {
    return NextResponse.json({ user: null }, { status: 401 });
  }

  // Verify current role and profile from DB (catches admin-initiated changes and user onboarding)
  let currentRole = session.role;
  let roleChanged = false;
  let dbCampusId = (session as any).campusId || "";
  let dbCampus = session.campus || "";
  let dbFullName = session.fullName;
  let dbStudentId: string | undefined = undefined;
  let hasActiveSubscription: boolean | undefined = undefined;
  let paymentStatus: string | undefined = undefined;
  let dbPhotoUrl: string | undefined = (session as any).photoUrl || session.avatarUrl;

  // 1. Fast Redis cache check
  try {
    const { getCachedUserRole } = await import("@/lib/redis");
    const cachedRole = await getCachedUserRole(session.userId);
    if (cachedRole && cachedRole !== session.role) {
      currentRole = cachedRole;
      roleChanged = true;
    }
  } catch (e) {
    // Non-fatal
  }

  try {
    const { data: dbUser } = await supabaseAdmin
      .from("users")
      .select("role, full_name, campus_id, photo_url")
      .eq("id", session.userId)
      .maybeSingle();

    if (dbUser) {
      if (dbUser.role && dbUser.role !== session.role) {
        currentRole = dbUser.role;
        roleChanged = true;
      }
      // Overwrite even when NULL so cleared campuses (e.g. super_admin / developer / unassigned) update the JWT.
      dbCampusId = dbUser.campus_id || "";
      if (!dbCampusId) dbCampus = "";
      if (dbUser.full_name) dbFullName = dbUser.full_name;
      if (dbUser.photo_url) {
        dbPhotoUrl = dbUser.photo_url;
      }

      // Keep Redis cache fresh
      try {
        const { setCachedUserRole } = await import("@/lib/redis");
        if (dbUser.role) await setCachedUserRole(session.userId, dbUser.role);
      } catch {}
    }

    if (currentRole === "student") {
      const byUser = await supabaseAdmin
        .from("students_full")
        .select("id, campus_id, campus, full_name, primary_stop_id, has_active_subscription, payment_status")
        .eq("user_id", session.userId)
        .order("created_at", { ascending: false })
        .limit(1);

      let st = byUser.data?.[0];
      if (!st && session.email) {
        const byEmail = await supabaseAdmin
          .from("students_full")
          .select("id, campus_id, campus, full_name, primary_stop_id, has_active_subscription, payment_status")
          .ilike("email", session.email.toLowerCase().trim())
          .order("created_at", { ascending: false })
          .limit(1);
        st = byEmail.data?.[0];
      }
      if (st) {
        if (st.campus_id) dbCampusId = st.campus_id;
        if (st.campus) dbCampus = st.campus;
        if (st.full_name && !dbFullName) dbFullName = st.full_name;
        dbStudentId = st.id;
        hasActiveSubscription = Boolean(st.has_active_subscription);
        paymentStatus = st.payment_status || "UNPAID";
      }
    }
  } catch (e) {
    // Non-fatal — proceed with JWT data if DB check fails
    console.warn("Session role DB check failed:", e);
  }

  const response = NextResponse.json({
    user: {
      id: session.userId,
      userId: session.userId,
      email: session.email,
      fullName: dbFullName,
      role: currentRole,
      campusId: dbCampusId,
      campus: dbCampus,
      photoUrl: dbPhotoUrl,
      avatarUrl: dbPhotoUrl,
      studentId: dbStudentId || (currentRole === "student" ? session.userId : undefined),
      hasActiveSubscription,
      paymentStatus,
      token: `tok_jwt_${Date.now()}`,
      createdAt: new Date().toISOString(),
    },
  });

  // Re-issue JWT cookie if role or campus has changed so all pages reflect latest campus
  const campusChanged = dbCampusId !== (session as any).campusId || dbCampus !== session.campus;
  if (roleChanged || campusChanged) {
    const newToken = await signToken({
      ...session,
      role: currentRole,
      campusId: dbCampusId,
      campus: dbCampus,
    } as any);
    response.headers.set("Set-Cookie", createSessionCookie(newToken));
  }

  return response;
}

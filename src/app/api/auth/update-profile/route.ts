import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { getSessionFromRequest } from "@/lib/jwt";
import { isSafeId } from "@/lib/security/safe-id";
import { invalidateUserCampusCaches } from "@/lib/security/campus-scope";
import { resolveChosenPickup } from "@/lib/students/pickup";

const optionalId = z
  .string()
  .trim()
  .max(64)
  .optional()
  .transform((v) => (v ? v : undefined))
  .refine((v) => v === undefined || isSafeId(v), { message: "Invalid id" });

const Body = z.object({
  fullName: z.string().trim().max(120).optional().transform((v) => (v ? v : undefined)),
  campusId: optionalId,
  campus: z.string().trim().max(120).optional().transform((v) => (v ? v : undefined)),
  primaryStopId: optionalId,
});

/**
 * POST /api/auth/update-profile
 * Body: { fullName?, campusId?, campus?, primaryStopId? } → { success: true } | { error }.
 * Updates the signed-in user's own profile (identity from the session only).
 * - Campus self-assignment is allowed ONLY once for unassigned student accounts.
 * - Initial stop assignment is allowed ONLY when the student has NO primary_stop_id yet (and no
 *   active pass or pending payment); it resolves route + zone on the server and excludes campus terminals.
 *   All subsequent stop/zone changes must go through /api/students/home-location.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Check your name, campus and stop, then try again." }, { status: 400 });
  }
  const { fullName, campusId, campus, primaryStopId } = parsed.data;

  try {
    const { data: existingUser, error: userErr } = await supabaseAdmin
      .from("users")
      .select("campus_id, role")
      .eq("id", session.userId)
      .maybeSingle();
    if (userErr) throw userErr;

    if (campusId) {
      const { data: row, error } = await supabaseAdmin.from("campuses").select("id").eq("id", campusId).maybeSingle();
      if (error) throw error;
      if (!row) return NextResponse.json({ error: "That campus no longer exists. Pick another campus." }, { status: 400 });
    }

    const isStudent = (existingUser?.role || session.role) === "student";
    const canSetCampus = isStudent && !existingUser?.campus_id;

    const updates: Record<string, string> = {};
    if (fullName) updates.full_name = fullName;
    if (campusId && canSetCampus) updates.campus_id = campusId;

    if (Object.keys(updates).length > 0) {
      const { error } = await supabaseAdmin.from("users").update(updates).eq("id", session.userId);
      if (error) throw error;
      if (updates.campus_id) await invalidateUserCampusCaches(session.userId);
    }

    // Keep the students row in sync (same campus rule; never allow overwriting an existing stop/zone here).
    const studentUpdates: Record<string, string> = {};
    if (fullName) studentUpdates.full_name = fullName;
    if (campusId && canSetCampus) studentUpdates.campus_id = campusId;
    if (campus && canSetCampus) studentUpdates.campus = campus;

    if (primaryStopId && isStudent) {
      const { data: st } = await supabaseAdmin
        .from("students_full")
        .select("id, campus_id, primary_stop_id, payment_status, has_active_subscription")
        .eq("user_id", session.userId)
        .maybeSingle();
      const targetCampusId = st?.campus_id || (canSetCampus ? campusId : existingUser?.campus_id) || null;
      const canSetInitialStop =
        st &&
        !st.primary_stop_id &&
        !st.has_active_subscription &&
        st.payment_status !== "APPROVED" &&
        st.payment_status !== "PENDING_APPROVAL" &&
        st.payment_status !== "PARTIALLY_PAID";
      if (canSetInitialStop) {
        const pickup = await resolveChosenPickup({ latitude: 0, longitude: 0 }, targetCampusId, primaryStopId);
        if (!pickup || !pickup.routeId) {
          return NextResponse.json({ error: "That stop cannot be selected as a pickup stop. Pick another stop." }, { status: 400 });
        }
        studentUpdates.primary_stop_id = pickup.stopId;
        studentUpdates.primary_route_id = pickup.routeId;
        studentUpdates.auto_assigned_stop_id = pickup.stopId;
        if (pickup.zoneId) studentUpdates.zone_id = pickup.zoneId;
      }
    }

    if (Object.keys(studentUpdates).length > 0) {
      const { error } = await supabaseAdmin.from("students").update(studentUpdates).eq("user_id", session.userId);
      if (error) throw error;
    }

    return NextResponse.json({ success: true });
  } catch (e: any) {
    console.error("update-profile error:", e?.message || e);
    return NextResponse.json({ error: "Could not save your profile. Try again." }, { status: 500 });
  }
}

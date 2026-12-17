import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { getSessionFromRequest } from "@/lib/jwt";
import { cacheSet, invalidateCachedStudentProfile } from "@/lib/redis";
import { createStudentId } from "@/lib/id";
import { isManageRole } from "@/lib/security/actor";
import { isSafeId } from "@/lib/security/safe-id";
import { isSubscriptionRowActive } from "@/lib/student-access";
import { resolveChosenPickup } from "@/lib/students/pickup";

export const dynamic = "force-dynamic";

/**
 * POST /api/students/profile
 * Creates or updates a student profile in the institutional database.
 * Security hardening:
 * - Students cannot change zone, stop, route, or autoAssignedStopId here once set (use /api/students/home-location
 *   so zone locks and prorated wallet upgrades are enforced).
 * - Never overwrites users.role on existing accounts.
 * - Uses parameterized filters (no interpolated .or()).
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ success: false, error: "Invalid request body" }, { status: 400 });
    }

    const {
      studentId,
      fullName,
      campusId,
      campus,
      semester,
      classId,
      zoneCode,
      phone,
      primaryStopId,
      emergencyContact,
    } = body as Record<string, any>;

    const cleanEmail = (session.email || "").toLowerCase().trim();
    const userId = session.userId;
    if (!isSafeId(userId)) {
      return NextResponse.json({ success: false, error: "Invalid session." }, { status: 401 });
    }
    const isStaffOrAdmin = isManageRole(session.role || "");

    // 1. Check existing student row using safe parameterized eq filters.
    const selectCols =
      "id, photo_url, photo_locked, campus_id, campus, payment_status, has_active_subscription, subscription_expiry_date, transport_access_suspended, student_id_code, primary_stop_id";
    let existingStudent: any = null;
    const byUser = await supabaseAdmin.from("students_full").select(selectCols).eq("user_id", userId).limit(1).maybeSingle();
    existingStudent = byUser.data ?? null;
    if (!existingStudent && isSafeId(`stud-${userId}`)) {
      const byId = await supabaseAdmin.from("students_full").select(selectCols).eq("id", `stud-${userId}`).limit(1).maybeSingle();
      existingStudent = byId.data ?? null;
    }

    const existingStudentId: string | null = existingStudent?.id || null;
    const existingCampusId: string | null = existingStudent?.campus_id || null;
    const existingCampus: string | null = existingStudent?.campus || null;
    const existingPaymentStatus: string | null = existingStudent?.payment_status || null;
    const existingStudentIdCode: string | null = existingStudent?.student_id_code || null;

    const hasActiveSubscription = existingStudent ? isSubscriptionRowActive(existingStudent) : false;
    const isPendingOrPartial =
      !hasActiveSubscription && (existingPaymentStatus === "PENDING_APPROVAL" || existingPaymentStatus === "PARTIALLY_PAID");
    const isLocked = !isStaffOrAdmin && (hasActiveSubscription || isPendingOrPartial);

    // Campus lock: non-staff cannot switch campus once assigned to a student row (or when locked).
    const effectiveCampusId =
      !isStaffOrAdmin && existingCampusId ? existingCampusId : campusId || existingCampusId || null;
    const effectiveCampus =
      !isStaffOrAdmin && existingCampus ? existingCampus : (campus || existingCampus || session.campus || "").trim() || null;

    const finalStudentId = existingStudentId || (typeof studentId === "string" && isSafeId(studentId) ? studentId : null) || createStudentId();

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const validClassId = classId && uuidRegex.test(classId) ? classId : null;

    const rawStudentIdCode = (body.studentIdCode || body.studentId || body.student_id || "").trim().toUpperCase();
    let autoExtractedStudentId = "";
    if (cleanEmail) {
      const localPart = cleanEmail.split("@")[0] || "";
      const match = localPart.match(/\b\d{7,10}\b/) || localPart.match(/([a-zA-Z]{1,4}-\d{6,10})/i);
      if (match) autoExtractedStudentId = match[0].toUpperCase();
    }
    const effectiveStudentIdCode = rawStudentIdCode || autoExtractedStudentId || existingStudentIdCode || null;

    const studentData: Record<string, any> = {
      id: finalStudentId,
      user_id: userId,
      full_name: (fullName || session.fullName || "").trim(),
      campus_id: effectiveCampusId,
      campus: effectiveCampus,
      semester: (semester || "").trim() || null,
    };
    if (emergencyContact) studentData.emergency_contact = emergencyContact;
    if (effectiveStudentIdCode) studentData.student_id_code = effectiveStudentIdCode;
    if (validClassId) studentData.class_id = validClassId;

    // Never accept raw zoneCode / primaryStopId / autoAssignedStopId updates from existing student accounts.
    // Managers or brand-new students with no stop yet go through server-side pickup validation.
    if (isStaffOrAdmin && primaryStopId && isSafeId(String(primaryStopId))) {
      const pickup = await resolveChosenPickup(
        { latitude: Number(body.homeLatitude) || 0, longitude: Number(body.homeLongitude) || 0 },
        effectiveCampusId,
        String(primaryStopId)
      );
      if (pickup && pickup.routeId) {
        studentData.primary_stop_id = pickup.stopId;
        studentData.primary_route_id = pickup.routeId;
        studentData.auto_assigned_stop_id = pickup.stopId;
        if (pickup.zoneId) studentData.zone_id = pickup.zoneId;
      }
    } else if (!existingStudent?.primary_stop_id && !isLocked && primaryStopId && isSafeId(String(primaryStopId))) {
      const pickup = await resolveChosenPickup(
        { latitude: Number(body.homeLatitude) || 0, longitude: Number(body.homeLongitude) || 0 },
        effectiveCampusId,
        String(primaryStopId)
      );
      if (!pickup || !pickup.routeId) {
        return NextResponse.json({ success: false, error: "Choose a valid pickup stop served by a bus route." }, { status: 400 });
      }
      studentData.primary_stop_id = pickup.stopId;
      studentData.primary_route_id = pickup.routeId;
      studentData.auto_assigned_stop_id = pickup.stopId;
      if (pickup.zoneId) studentData.zone_id = pickup.zoneId;
    } else if (isStaffOrAdmin && zoneCode && effectiveCampusId) {
      const { data: zone } = await supabaseAdmin
        .from("transit_zones")
        .select("id")
        .eq("code", String(zoneCode))
        .eq("campus_id", effectiveCampusId)
        .maybeSingle();
      if (zone?.id) studentData.zone_id = zone.id;
    }

    if (body.homeLatitude !== undefined && body.homeLatitude !== null && Number.isFinite(Number(body.homeLatitude))) {
      const lat = Number(body.homeLatitude);
      if (Math.abs(lat) <= 90) studentData.home_latitude = lat;
    }
    if (body.homeLongitude !== undefined && body.homeLongitude !== null && Number.isFinite(Number(body.homeLongitude))) {
      const lng = Number(body.homeLongitude);
      if (Math.abs(lng) <= 180) studentData.home_longitude = lng;
    }
    if (body.homeAddress) {
      studentData.home_address = String(body.homeAddress).trim().slice(0, 300);
    }

    let finalPhotoUrl = null;
    let finalPhotoLocked = false;
    if (body.photoUrl && isStaffOrAdmin) {
      finalPhotoUrl = body.photoUrl;
      finalPhotoLocked = hasActiveSubscription;
      studentData.photo_locked = finalPhotoLocked;
    }

    // 4. Guarantee users table entry exists FIRST without overwriting existing users.role!
    const { data: existingUserRow } = await supabaseAdmin.from("users").select("id, role").eq("id", userId).maybeSingle();
    if (existingUserRow) {
      const userUpdate: Record<string, any> = {
        full_name: studentData.full_name,
        phone: (phone || "").trim() || null,
      };
      if (!existingCampusId && studentData.campus_id && existingUserRow.role === "student") {
        userUpdate.campus_id = studentData.campus_id;
      }
      if (finalPhotoUrl) {
        userUpdate.photo_url = finalPhotoUrl;
        userUpdate.photo_locked = finalPhotoLocked;
      }
      const { error: userErr } = await supabaseAdmin.from("users").update(userUpdate).eq("id", userId);
      if (userErr) {
        console.error("Supabase user profile update error:", userErr);
        return NextResponse.json({ success: false, error: "Could not update user profile." }, { status: 500 });
      }
    } else {
      const { error: userErr } = await supabaseAdmin.from("users").insert({
        id: userId,
        email: cleanEmail,
        full_name: studentData.full_name,
        phone: (phone || "").trim() || null,
        campus_id: studentData.campus_id,
        role: "student",
        provider: "Institutional SSO",
        ...(finalPhotoUrl ? { photo_url: finalPhotoUrl, photo_locked: finalPhotoLocked } : {}),
      });
      if (userErr) {
        console.error("Supabase user profile insert error:", userErr);
        return NextResponse.json({ success: false, error: "Could not create user profile." }, { status: 500 });
      }
    }

    // 5. Upsert student record
    const { data: savedStudent, error: studentErr } = await supabaseAdmin
      .from("students")
      .upsert(studentData, { onConflict: "user_id" })
      .select()
      .single();

    if (studentErr) {
      console.error("Supabase student profile upsert error:", studentErr);
      return NextResponse.json({ success: false, error: "Could not save student profile." }, { status: 500 });
    }

    await invalidateCachedStudentProfile([userId, finalStudentId, cleanEmail]);
    if (finalPhotoUrl) {
      await cacheSet(`student:photo:${userId}`, finalPhotoUrl, 300);
    }

    return NextResponse.json({
      success: true,
      message: "Student profile saved and verified successfully",
      student: savedStudent,
    });
  } catch (err: any) {
    console.error("Error in POST /api/students/profile:", err?.message || err);
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { getSessionFromRequest } from "@/lib/jwt";
import { cacheDel } from "@/lib/redis";
import { executeDailyRollover } from "@/lib/daily-rollover";
import { actorFromSession } from "@/lib/audit/log";
import { isAdminRole } from "@/lib/security/roles";

export const dynamic = "force-dynamic";

const VALID_DAYS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
];

/**
 * GET /api/teacher/schedule-shift
 * Fetches:
 * 1. Assigned classes for the authenticated teacher (with enrollment & commuter counts)
 * 2. All active fleet shifts (shifts table)
 * 3. Existing weekly shift schedules (class_shift_schedules) for these classes
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json(
        { success: false, message: "Unauthorized: Please sign in." },
        { status: 401 }
      );
    }

    const teacherUserId = session.userId || (session as any).id;
    const isTeacherOrAdmin =
      session.role === "teacher" ||
      session.role === "faculty" ||
      isAdminRole(session.role) ||
      session.role === "transport_manager";

    if (!isTeacherOrAdmin) {
      return NextResponse.json(
        {
          success: false,
          message: "Only teachers or fleet administrators can access shift scheduling.",
        },
        { status: 403 }
      );
    }

    // 1. Fetch allocated classes for this teacher
    const { data: allocations, error: allocErr } = await supabaseAdmin
      .from("class_teachers")
      .select("class_id, is_primary")
      .eq("teacher_id", teacherUserId);

    if (allocErr) throw allocErr;

    let allocatedClasses: any[] = [];
    if (allocations && allocations.length > 0) {
      const classIds = allocations.map((a: any) => a.class_id);
      const { data: expandedCls } = await supabaseAdmin
        .from("v_classes_expanded")
        .select("*")
        .in("id", classIds);
      allocatedClasses = (expandedCls || []).map((c: any) => ({
        ...c,
        isPrimary: allocations.find((a: any) => a.class_id === c.id)?.is_primary || false,
      }));
    }

    // Elevated admin fallback: if no direct allocations, can view all active classes
    const isElevated =
      isAdminRole(session.role) || session.role === "transport_manager";
    if (allocatedClasses.length === 0 && isElevated) {
      const { data: allCls } = await supabaseAdmin
        .from("v_classes_expanded")
        .select("*")
        .eq("is_active", true)
        .order("name", { ascending: true });
      allocatedClasses = (allCls || []).map((c: any) => ({
        ...c,
        isPrimary: false,
      }));
    }

    const classIds = allocatedClasses.map((c) => c.id);

    // 2. Fetch enrolled students and commuter counts per class
    let studentCounts: Record<string, { total: number; commuters: number }> = {};
    if (classIds.length > 0) {
      const { data: studentsData } = await supabaseAdmin
        .from("students")
        .select("id, class_id, transport_access_suspended")
        .in("class_id", classIds);

      (studentsData || []).forEach((s) => {
        if (!s.class_id) return;
        if (!studentCounts[s.class_id]) {
          studentCounts[s.class_id] = { total: 0, commuters: 0 };
        }
        studentCounts[s.class_id].total += 1;
        if (!s.transport_access_suspended) {
          studentCounts[s.class_id].commuters += 1;
        }
      });
    }

    const classesWithStats = allocatedClasses.map((c) => ({
      id: c.id,
      name: c.name,
      course: c.course || "",
      semester: c.semester || "",
      year: c.year || "",
      section: c.section || "",
      department: c.department || "",
      specialization: c.specialization || "",
      isPrimary: c.isPrimary ?? false,
      isActive: c.is_active ?? true,
      studentCount: studentCounts[c.id]?.total || 0,
      activeCommuters: studentCounts[c.id]?.commuters || 0,
    }));

    // 3. Fetch active daily commuter shifts
    const { data: shifts, error: shiftsErr } = await supabaseAdmin
      .from("shifts")
      .select("id, name, type, start_time, end_time, direction, is_special, is_active")
      .eq("is_active", true)
      .or("is_special.is.null,is_special.eq.false")
      .in("direction", ["HOME_TO_CAMPUS", "CAMPUS_TO_HOME"])
      .order("start_time", { ascending: true });

    if (shiftsErr) throw shiftsErr;

    // 4. Fetch existing weekly schedules for these classes
    let schedules: any[] = [];
    if (classIds.length > 0) {
      const { data: schedData, error: schedErr } = await supabaseAdmin
        .from("class_shift_schedules")
        .select("*")
        .in("class_id", classIds);

      if (schedErr) throw schedErr;
      schedules = schedData || [];
    }

    return NextResponse.json({
      success: true,
      teacher: {
        id: teacherUserId,
        name: session.fullName || (session as any).name || "Faculty Member",
        email: session.email,
        role: session.role,
      },
      classes: classesWithStats,
      shifts: shifts || [],
      schedules,
    });
  } catch (error: any) {
    console.error("[api/teacher/schedule-shift] GET error:", error);
    return NextResponse.json(
      {
        success: false,
        message: error.message || "Failed to load shift schedule data.",
      },
      { status: 500 }
    );
  }
}

/**
 * POST /api/teacher/schedule-shift
 * Updates weekly shift schedules for one or more classes.
 * Synchronizes:
 * 1. public.class_shift_schedules (Single Source of Truth)
 * 2. public.shift_demands (Physical Transit Engine Demands)
 * 3. public.classes.shift_schedule (JSON snapshot compatibility)
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json(
        { success: false, message: "Unauthorized: Please sign in." },
        { status: 401 }
      );
    }

    const teacherUserId = session.userId || (session as any).id;
    const isTeacherOrAdmin =
      session.role === "teacher" ||
      session.role === "faculty" ||
      isAdminRole(session.role) ||
      session.role === "transport_manager";

    if (!isTeacherOrAdmin) {
      return NextResponse.json(
        { success: false, message: "Forbidden: Insufficient permissions." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { classIds, schedules } = body;

    if (!Array.isArray(classIds) || classIds.length === 0) {
      return NextResponse.json(
        { success: false, message: "Please specify at least one target class." },
        { status: 400 }
      );
    }

    if (!Array.isArray(schedules) || schedules.length === 0) {
      return NextResponse.json(
        { success: false, message: "Schedule entries are required." },
        { status: 400 }
      );
    }

    // Verify teacher authorization for each class
    const isElevated =
      isAdminRole(session.role) || session.role === "transport_manager";

    if (!isElevated) {
      const { data: authorizedAllocations } = await supabaseAdmin
        .from("class_teachers")
        .select("class_id")
        .eq("teacher_id", teacherUserId)
        .in("class_id", classIds);

      const authorizedSet = new Set(
        (authorizedAllocations || []).map((a) => a.class_id)
      );
      const unauthorizedClass = classIds.find((id) => !authorizedSet.has(id));
      if (unauthorizedClass) {
        return NextResponse.json(
          {
            success: false,
            message:
              "You are not authorized to update shift schedules for one or more selected classes.",
          },
          { status: 403 }
        );
      }
    }

    // Fetch student counts for affected classes for shift_demands population
    const { data: studentsData } = await supabaseAdmin
      .from("students")
      .select("id, class_id, transport_access_suspended")
      .in("class_id", classIds);

    const studentCounts: Record<string, { total: number; commuters: number }> = {};
    (studentsData || []).forEach((s) => {
      if (!s.class_id) return;
      if (!studentCounts[s.class_id]) {
        studentCounts[s.class_id] = { total: 0, commuters: 0 };
      }
      studentCounts[s.class_id].total += 1;
      if (!s.transport_access_suspended) {
        studentCounts[s.class_id].commuters += 1;
      }
    });

    const nowIso = new Date().toISOString();
    const classShiftRows: any[] = [];
    const shiftDemandRows: any[] = [];

    for (const classId of classIds) {
      const counts = studentCounts[classId] || { total: 0, commuters: 0 };

      // Build JSON representation for classes.shift_schedule column
      const jsonShiftSchedule: Record<string, any> = {};

      for (const entry of schedules) {
        const day = (entry.day_of_week || entry.dayOfWeek || "").toUpperCase().trim();
        if (!VALID_DAYS.includes(day)) continue;

        const incomingRaw = entry.incoming_shift_id || entry.incomingShiftId || null;
        const outgoingRaw = entry.outgoing_shift_id || entry.outgoingShiftId || null;
        const offFlag = entry.is_today_off ?? entry.isTodayOff;
        // "On" with no shift used to be saved as a day off while the response said "saved".
        if (offFlag === false && !incomingRaw && !outgoingRaw) {
          return NextResponse.json(
            { success: false, message: `${day.charAt(0)}${day.slice(1).toLowerCase()} is switched on but has no shift. Pick an incoming or outgoing shift, or mark it as a day off.` },
            { status: 400 }
          );
        }
        const isOff = Boolean(offFlag) || (!incomingRaw && !outgoingRaw);
        const incomingId = isOff ? null : incomingRaw;
        const outgoingId = isOff ? null : outgoingRaw;
        const notes = entry.notes || null;

        classShiftRows.push({
          class_id: classId,
          day_of_week: day,
          incoming_shift_id: incomingId,
          outgoing_shift_id: outgoingId,
          is_today_off: isOff,
          notes,
          updated_at: nowIso,
        });

        shiftDemandRows.push({
          class_id: classId,
          day_of_week: day,
          incoming_shift_id: incomingId,
          outgoing_shift_id: outgoingId,
          is_today_off: isOff,
          total_students: counts.total,
          active_commuters: counts.commuters,
          notes,
          updated_at: nowIso,
        });

        jsonShiftSchedule[day.toLowerCase()] = {
          enabled: !isOff,
          incomingShiftId: incomingId,
          outgoingShiftId: outgoingId,
          notes,
        };
      }

    }

    // 1. Batch Upsert to class_shift_schedules
    if (classShiftRows.length > 0) {
      const { error: upsertSchedErr } = await supabaseAdmin
        .from("class_shift_schedules")
        .upsert(classShiftRows, { onConflict: "class_id,day_of_week" });

      if (upsertSchedErr) {
        console.error("class_shift_schedules upsert error:", upsertSchedErr);
        throw upsertSchedErr;
      }
    }

    // 2. Batch Upsert to shift_demands
    if (shiftDemandRows.length > 0) {
      const { error: upsertDemandErr } = await supabaseAdmin
        .from("shift_demands")
        .upsert(shiftDemandRows, { onConflict: "class_id,day_of_week" });

      if (upsertDemandErr) {
        console.error("shift_demands upsert error:", upsertDemandErr);
        // Do not fail the whole request if shift_demands triggers conflict
      }
    }

    // Today's trips were planned at 00:05 IST from the timetable as it was then. If today's row
    // changed (e.g. Sunday switched on), add the trips that are now missing (existing trips are
    // never changed or removed), and drop the cached schedule so students see it at once.
    // The 5-minute boarding chart then books the students on them.
    const todayName = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"][new Date(Date.now() + 5.5 * 3600_000).getUTCDay()];
    const touched = Array.from(new Set(classShiftRows.map((r: any) => String(r.day_of_week))));
    await Promise.all(
      classShiftRows.map((r: any) => cacheDel(`schedule:class:${r.class_id}:${r.day_of_week}`).catch(() => false))
    );
    let todayTrips: { created: number; message: string } | null = null;
    let seatsReleased = 0;
    if (touched.includes(todayName)) {
      // Seats the chart made today on a shift the class no longer uses today (day off, or a
      // different shift) are released, and the students told (migration 20261121).
      const todayClassIds = classShiftRows.filter((r: any) => r.day_of_week === todayName).map((r: any) => String(r.class_id));
      const { data: released, error: relErr } = await supabaseAdmin.rpc("release_off_timetable_seats" as never, {
        p_class_ids: todayClassIds,
        p_actor: session.userId,
        p_actor_role: session.role,
      } as never);
      if (relErr && relErr.code !== "PGRST202") console.error("[schedule-shift] release seats:", relErr.message);
      seatsReleased = Number(released) || 0;
    }
    if (touched.includes(todayName) && classShiftRows.some((r: any) => r.day_of_week === todayName && !r.is_today_off)) {
      const roll = await executeDailyRollover(undefined, { force: true, triggeredBy: "TIMETABLE_CHANGE", actor: actorFromSession(session) });
      todayTrips = { created: roll.success ? roll.newTripsCount : 0, message: roll.message };
      if (!roll.success) console.error("[schedule-shift] filling today's trips failed:", roll.message);
    }

    return NextResponse.json({
      success: true,
      todayTrips,
      seatsReleased,
      message: `Shift schedule successfully updated for ${classIds.length} academic ${
        classIds.length === 1 ? "class" : "classes"
      }.`,
      updatedCount: classShiftRows.length,
    });
  } catch (error: any) {
    console.error("[api/teacher/schedule-shift] POST error:", error);
    return NextResponse.json(
      {
        success: false,
        message: error.message || "Failed to update academic shift schedule.",
      },
      { status: 500 }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { getSessionFromRequest } from "@/lib/jwt";
import { resolveStudentScope } from "@/lib/security/student-scope";

export const dynamic = "force-dynamic";

/**
 * Student Shift Preferences API
 *
 * GET  → current preferred incoming/outgoing shift + eligible options
 * PUT  → save new preferences
 *
 * Rules:
 *   - preferred incoming must start BEFORE the teacher-assigned incoming shift
 *   - preferred outgoing must start AFTER  the teacher-assigned outgoing shift
 *   - if the student's class has no schedule for that day, no preferences can be set
 */

function timeToMinutes(t: string | null): number | null {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  return Number.isFinite(h) ? h * 60 + (Number.isFinite(m) ? m : 0) : null;
}

async function getTeacherShiftsForStudent(studentId: string) {
  // Get the student's class
  const { data: student } = await supabaseAdmin
    .from("students")
    .select("class_id")
    .eq("id", studentId)
    .maybeSingle();

  if (!student?.class_id) return null;

  // Get today's day-of-week (IST)
  const days = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const ist = new Date(now.getTime() + istOffset);
  const dow = days[ist.getUTCDay()];

  // Get class schedule for today
  const { data: css } = await supabaseAdmin
    .from("class_shift_schedules")
    .select("incoming_shift_id, outgoing_shift_id, is_today_off")
    .eq("class_id", student.class_id)
    .eq("day_of_week", dow)
    .maybeSingle();

  return { classId: student.class_id, schedule: css, dow };
}

export async function GET(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    const scope = await resolveStudentScope(session, req.nextUrl.searchParams.get("studentId"));
    if (!scope.ok) {
      return NextResponse.json({ success: false, message: scope.error }, { status: scope.status });
    }

    // 1. Current preferences
    const { data: student } = await supabaseAdmin
      .from("students")
      .select("id, preferred_incoming_shift_id, preferred_outgoing_shift_id, class_id")
      .eq("id", scope.studentId)
      .maybeSingle();

    // 2. All active commuter shifts (exclude legacy special or inter-campus shifts)
    const { data: allShifts } = await supabaseAdmin
      .from("shifts")
      .select("id, name, direction, start_time, end_time, type")
      .eq("is_active", true)
      .or("is_special.is.null,is_special.eq.false")
      .in("direction", ["HOME_TO_CAMPUS", "CAMPUS_TO_HOME"])
      .order("start_time", { ascending: true });

    // 3. Teacher-assigned shifts for today
    const ctx = await getTeacherShiftsForStudent(scope.studentId);

    const incomingShifts = (allShifts || []).filter((s) => s.direction === "HOME_TO_CAMPUS");
    const outgoingShifts = (allShifts || []).filter((s) => s.direction === "CAMPUS_TO_HOME");

    let teacherIncoming: typeof allShifts extends (infer T)[] | null ? T | null : never = null;
    let teacherOutgoing: typeof allShifts extends (infer T)[] | null ? T | null : never = null;

    if (ctx?.schedule && !ctx.schedule.is_today_off) {
      teacherIncoming = (allShifts || []).find((s) => s.id === ctx.schedule!.incoming_shift_id) || null;
      teacherOutgoing = (allShifts || []).find((s) => s.id === ctx.schedule!.outgoing_shift_id) || null;
    }

    // Eligible incoming: must start BEFORE teacher's incoming shift
    const teacherIncomingMinutes = timeToMinutes(teacherIncoming?.start_time ?? null);
    const eligibleIncoming = teacherIncomingMinutes != null
      ? incomingShifts.filter((s) => {
          const mins = timeToMinutes(s.start_time);
          return mins != null && mins < teacherIncomingMinutes && s.id !== teacherIncoming!.id;
        })
      : [];

    // Eligible outgoing: must start AFTER teacher's outgoing shift
    const teacherOutgoingMinutes = timeToMinutes(teacherOutgoing?.start_time ?? null);
    const eligibleOutgoing = teacherOutgoingMinutes != null
      ? outgoingShifts.filter((s) => {
          const mins = timeToMinutes(s.start_time);
          return mins != null && mins > teacherOutgoingMinutes && s.id !== teacherOutgoing!.id;
        })
      : [];

    return NextResponse.json({
      success: true,
      preferences: {
        preferredIncomingShiftId: student?.preferred_incoming_shift_id || null,
        preferredOutgoingShiftId: student?.preferred_outgoing_shift_id || null,
      },
      teacherDefaults: {
        incomingShiftId: teacherIncoming?.id || null,
        incomingShiftName: teacherIncoming?.name || null,
        incomingStartTime: teacherIncoming?.start_time || null,
        outgoingShiftId: teacherOutgoing?.id || null,
        outgoingShiftName: teacherOutgoing?.name || null,
        outgoingStartTime: teacherOutgoing?.start_time || null,
      },
      eligibleIncoming: eligibleIncoming.map((s) => ({
        id: s.id,
        name: s.name,
        startTime: s.start_time,
        endTime: s.end_time,
      })),
      eligibleOutgoing: eligibleOutgoing.map((s) => ({
        id: s.id,
        name: s.name,
        startTime: s.start_time,
        endTime: s.end_time,
      })),
      dayOfWeek: ctx?.dow || null,
      isTodayOff: ctx?.schedule?.is_today_off || false,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err.message || "Failed to fetch shift preferences." },
      { status: 500 },
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    const body = await req.json();
    const scope = await resolveStudentScope(session, body.studentId);
    if (!scope.ok) {
      return NextResponse.json({ success: false, message: scope.error }, { status: scope.status });
    }

    const { preferredIncomingShiftId, preferredOutgoingShiftId } = body;

    // Validate shift ids if provided
    if (preferredIncomingShiftId) {
      const { data: sh } = await supabaseAdmin
        .from("shifts")
        .select("id, direction, start_time, is_active")
        .eq("id", preferredIncomingShiftId)
        .maybeSingle();
      if (!sh || !sh.is_active) {
        return NextResponse.json({ success: false, message: "Invalid incoming shift." }, { status: 400 });
      }
      if (sh.direction !== "HOME_TO_CAMPUS") {
        return NextResponse.json({ success: false, message: "Incoming shift must be HOME_TO_CAMPUS direction." }, { status: 400 });
      }

      // Verify it starts BEFORE the teacher's incoming shift
      const ctx = await getTeacherShiftsForStudent(scope.studentId);
      if (ctx?.schedule?.incoming_shift_id) {
        const { data: teacherSh } = await supabaseAdmin
          .from("shifts")
          .select("start_time")
          .eq("id", ctx.schedule.incoming_shift_id)
          .maybeSingle();
        const prefMins = timeToMinutes(sh.start_time);
        const teacherMins = timeToMinutes(teacherSh?.start_time ?? null);
        if (prefMins != null && teacherMins != null && prefMins >= teacherMins) {
          return NextResponse.json(
            { success: false, message: "Preferred incoming shift must start before your class's assigned shift." },
            { status: 400 },
          );
        }
      }
    }

    if (preferredOutgoingShiftId) {
      const { data: sh } = await supabaseAdmin
        .from("shifts")
        .select("id, direction, start_time, is_active")
        .eq("id", preferredOutgoingShiftId)
        .maybeSingle();
      if (!sh || !sh.is_active) {
        return NextResponse.json({ success: false, message: "Invalid outgoing shift." }, { status: 400 });
      }
      if (sh.direction !== "CAMPUS_TO_HOME") {
        return NextResponse.json({ success: false, message: "Outgoing shift must be CAMPUS_TO_HOME direction." }, { status: 400 });
      }

      // Verify it starts AFTER the teacher's outgoing shift
      const ctx = await getTeacherShiftsForStudent(scope.studentId);
      if (ctx?.schedule?.outgoing_shift_id) {
        const { data: teacherSh } = await supabaseAdmin
          .from("shifts")
          .select("start_time")
          .eq("id", ctx.schedule.outgoing_shift_id)
          .maybeSingle();
        const prefMins = timeToMinutes(sh.start_time);
        const teacherMins = timeToMinutes(teacherSh?.start_time ?? null);
        if (prefMins != null && teacherMins != null && prefMins <= teacherMins) {
          return NextResponse.json(
            { success: false, message: "Preferred outgoing shift must start after your class's assigned shift." },
            { status: 400 },
          );
        }
      }
    }

    // Save
    await supabaseAdmin
      .from("students")
      .update({
        preferred_incoming_shift_id: preferredIncomingShiftId || null,
        preferred_outgoing_shift_id: preferredOutgoingShiftId || null,
      })
      .eq("id", scope.studentId);

    return NextResponse.json({
      success: true,
      message: "Shift preferences saved. The boarding chart will use these from the next run.",
      preferences: {
        preferredIncomingShiftId: preferredIncomingShiftId || null,
        preferredOutgoingShiftId: preferredOutgoingShiftId || null,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err.message || "Failed to update shift preferences." },
      { status: 500 },
    );
  }
}


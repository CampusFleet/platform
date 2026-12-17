import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { getDayOfWeekIST, getCurrentTimeIST } from "@/lib/time-manager";
import { createAttendanceId } from "@/lib/id";
import { getSessionFromRequest } from "@/lib/jwt";
import { verifyStudentPass } from "@/lib/security/student-pass";
import { isSafeId } from "@/lib/security/safe-id";
import { isManageRole } from "@/lib/security/actor";
import { crewsBusToday } from "@/lib/gate/ingest";
import { crewScanDecision, isLeavingCampusTrip, managerScanDecision, type TodaysBooking } from "@/lib/attendance/scan-scope";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { waitUntil } from "@vercel/functions";
import { COMMUTER_ROLES, studentRecipientUserIds } from "@/lib/notifications/recipients";

/**
 * QR-Based Bus Boarding (Attendance Architecture)
 * Business Rule: If a student has a class scheduled at the boarding time,
 * boarding MUST be rejected immediately with explicit lecture details.
 */
const SCANNER_ROLES = ["conductor", "driver", "transport_admin", "transport_manager"];
const CREW_SCANNER_ROLES = ["conductor", "driver"];

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const nowIstMinutes = () => {
  const d = new Date(Date.now() + 5.5 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

/** The student's bookings for today (not cancelled), with bus number, seat and trip status. Server-only. */
async function loadTodaysBookings(studentId: string): Promise<TodaysBooking[]> {
  const { data } = await (supabaseAdmin as any)
    .from("bus_reservations")
    .select("trip_id, bus_id, chosen_seat, auto_assigned_seat, status, shift:shifts(start_time), bus:buses(bus_number), trip:trips(status)")
    .eq("student_id", studentId)
    .eq("reservation_date", todayIst())
    .neq("status", "CANCELLED");
  return ((data || []) as any[])
    .filter((r) => r.trip_id)
    .map((r) => ({
      tripId: r.trip_id,
      busId: r.bus_id ?? null,
      busNumber: r.bus?.bus_number ?? null,
      seat: r.chosen_seat || r.auto_assigned_seat || null,
      tripStatus: r.trip?.status ?? null,
      startTime: r.shift?.start_time ?? null,
    }));
}

export async function POST(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ success: false, status: "UNAUTHORIZED", message: "Authentication required." }, { status: 401 });
    }
    if (!SCANNER_ROLES.includes(session.role)) {
      return NextResponse.json({ success: false, status: "FORBIDDEN", message: "Only bus crew can verify boarding passes." }, { status: 403 });
    }

    const body = await req.json();
    const { rawCode, qrData, busId, action = "CONFIRM_BOARDING" } = body;
    let tripId: string | null = typeof body.tripId === "string" && body.tripId ? body.tripId : null;
    const isCrew = CREW_SCANNER_ROLES.includes(session.role);
    // The verifier identity comes from the session, never from the request body.
    const conductorName = session.fullName || session.email || session.userId;
    const scanPayload = rawCode || qrData;

    if (!scanPayload) {
      return NextResponse.json(
        { success: false, status: "INVALID_INPUT", message: "Scan payload or QR code is missing." },
        { status: 400 }
      );
    }

    // 1. Parse payload (supports JSON dynamic token, Universal Verification URL, or plain ID)
    let parsedPayload: any = null;
    let urlStudentId: string | null = null;

    if (typeof scanPayload === "string") {
      try {
        parsedPayload = JSON.parse(scanPayload);
      } catch {
        // Check if scanned code is a verification URL (e.g., /verify/student?id=...)
        if (scanPayload.includes("http://") || scanPayload.includes("https://") || scanPayload.includes("/verify/student")) {
          try {
            const urlObj = new URL(scanPayload, "https://campusfleet.vercel.app");
            urlStudentId = urlObj.searchParams.get("id") || urlObj.searchParams.get("studentId") || urlObj.searchParams.get("sid");
          } catch {
            // Not a valid URL
          }
        }
      }
    }

    // Dynamic pass anti-forgery / anti-screenshot: the server-issued HMAC must verify.
    // (Plain student IDs and ID-card verification URLs remain a manual exception path:
    // the conductor confirms identity against the official photo before boarding.)
    const isDynamicPass =
      parsedPayload &&
      (parsedPayload.type === "DYNAMIC_PASS" || parsedPayload.window !== undefined || parsedPayload.sig !== undefined || parsedPayload.bookingId !== undefined);
    // The rotating QR pass is a permanent backup scanned by staff: it is never switched off by the boarding-method settings.
    if (isDynamicPass) {
      const pass = verifyStudentPass(parsedPayload);
      if (!pass.valid) {
        return NextResponse.json(
          {
            success: false,
            status: pass.code === "EXPIRED_PASS" ? "EXPIRED_QR" : "REJECTED",
            code: pass.code === "EXPIRED_PASS" ? "EXPIRED_DYNAMIC_PASS" : pass.code,
            message: `SECURITY ALERT: ${pass.message}`,
            studentName: parsedPayload.studentName || undefined,
          },
          { status: pass.code === "EXPIRED_PASS" ? 400 : 403 }
        );
      }
    }

    const studentIdPayload = parsedPayload?.studentId || urlStudentId || (typeof scanPayload === "string" && !scanPayload.startsWith("{") && !scanPayload.includes("http") ? scanPayload.trim() : "");
    // Fallback if old QR uses bookingId, we just assume the ID is the studentId or query it later.
    const fallbackId = parsedPayload?.bookingId || parsedPayload?.id;
    const searchId = studentIdPayload || fallbackId;

    if (!searchId) {
      return NextResponse.json(
        { success: false, status: "INVALID_INPUT", message: "Student ID missing from QR code." },
        { status: 400 }
      );
    }
    if (!isSafeId(searchId) || (tripId && !isSafeId(tripId))) {
      return NextResponse.json(
        { success: false, status: "INVALID_INPUT", message: "Malformed identifier in scanned code." },
        { status: 400 }
      );
    }

    // 2. Query Student from Database view (with verified official photo and college student ID)
    let { data: studentsFound, error: studentErr } = await supabaseAdmin
      .from("students_full")
      .select("id, full_name, email, phone, class_id, class_name, transport_access_suspended, photo_url, department, semester, payment_status, primary_route_id, primary_stop_id, student_id_code")
      .or(`id.eq.${searchId},user_id.eq.${searchId}`)
      .limit(1);

    let student = studentsFound?.[0];

    if (studentErr || !student) {
      // Check auto-reservations by booking code or reservation ID
      const { data: oldBooking } = await supabaseAdmin.from("bus_reservations").select("student_id").or(`booking_code.eq.${searchId},id.eq.${searchId}`).limit(1);
      if (oldBooking && oldBooking.length > 0) {
          const { data: st } = await supabaseAdmin.from("students_full").select("id, full_name, email, phone, class_id, class_name, transport_access_suspended, photo_url, department, semester, payment_status, primary_route_id, primary_stop_id, student_id_code").eq("id", oldBooking[0].student_id).limit(1);
          if (st && st[0]) {
              student = st[0];
          }
      }
      
      if (!student || !student.id) {
          return NextResponse.json(
            { success: false, status: "REJECTED", message: `UNVERIFIED PASS: No active student found for "${searchId}".` },
            { status: 404 }
          );
      }
    }

    const resolvedStudentId = student.id;
    const officialPhotoUrl = student.photo_url || null;

    // 3. Scope: which trip, and may this staff member board this student on it?
    const bookingsToday = await loadTodaysBookings(student.id);
    let todaysBooking: TodaysBooking | null = null;
    if (!tripId) {
      if (!isManageRole(session.role)) {
        return NextResponse.json({ success: false, status: "INVALID_INPUT", message: "tripId is required for attendance." }, { status: 400 });
      }
      // Manager scanner: board the student on their own booking for today.
      const decision = managerScanDecision(bookingsToday, nowIstMinutes(), busId ? Number(busId) : null);
      if (!decision.ok) {
        return NextResponse.json(
          {
            success: false,
            status: "NO_BOOKING",
            code: decision.code,
            message: `No bus booked today for ${student.full_name}.`,
            studentName: student.full_name,
            student: { id: student.id, fullName: student.full_name, studentIdCode: student.student_id_code || "", photoUrl: officialPhotoUrl, paymentStatus: student.payment_status },
          },
          { status: 404 }
        );
      }
      todaysBooking = decision.booking;
      tripId = decision.booking!.tripId;
    }

    const { data: trip } = await supabaseAdmin
      .from("trips")
      .select("*, buses(*), routes(id, name, route_kind), shifts(id, name, direction)")
      .eq("id", tripId)
      .maybeSingle();

    if (!trip) {
      return NextResponse.json({ success: false, status: "INVALID_INPUT", message: "This bus run was not found." }, { status: 404 });
    }

    if (isCrew) {
      // Crew may only board students booked on a trip of the bus they crew today.
      if (!trip.bus_id || !(await crewsBusToday(session.userId, Number(trip.bus_id)))) {
        return NextResponse.json(
          { success: false, status: "FORBIDDEN", code: "NOT_YOUR_BUS", message: "You can only board students on the bus you crew today." },
          { status: 403 }
        );
      }
      const decision = crewScanDecision(tripId, bookingsToday, nowIstMinutes());
      if (!decision.ok) {
        return NextResponse.json(
          { success: false, status: "WRONG_BUS", code: decision.code, message: decision.message, studentName: student.full_name },
          { status: 403 }
        );
      }
      todaysBooking = decision.booking;
    } else if (!todaysBooking) {
      todaysBooking = bookingsToday.find((b) => b.tripId === tripId) || null;
    }

    const bus = trip?.buses;
    const resolvedBusId = bus?.id || busId || null;
    const shiftDirection = (trip as any)?.shifts?.direction ?? null;
    
    // Check roaming
    const isRoaming = student.primary_route_id !== trip?.route_id;

    // 4. Prevent duplicate check-in (Single-Use Attendance Per Shift)
    const { data: existingAttendance } = await supabaseAdmin
        .from("attendance_records")
        .select("id, status, timestamp, method")
        .eq("student_id", resolvedStudentId)
        .eq("trip_id", tripId)
        .limit(1);

    if (existingAttendance && existingAttendance.length > 0 && existingAttendance[0].status === "BOARDED") {
      const boardedTime = existingAttendance[0].timestamp ? new Date(existingAttendance[0].timestamp).toLocaleTimeString() : "earlier today";
      return NextResponse.json(
        {
          success: false,
          status: "DUPLICATE",
          code: "ALREADY_BOARDED",
          message: `DUPLICATE REPLAY: Pass belongs to ${student.full_name}, who was ALREADY checked in at ${boardedTime}. Duplicate scan blocked.`,
          student: {
            id: student.id,
            fullName: student.full_name,
            photoUrl: officialPhotoUrl,
            department: student.department,
            semester: student.semester,
            className: student.class_name,
          },
          studentName: student.full_name,
          photoUrl: officialPhotoUrl,
          boardedAt: existingAttendance[0].timestamp,
        },
        { status: 409 }
      );
    }

    if (student.transport_access_suspended) {
      return NextResponse.json(
        { success: false, status: "REJECTED", message: `ACCESS SUSPENDED: Transport access for ${student.full_name} is suspended.` },
        { status: 403 }
      );
    }

    if (bus && (bus.status === "MAINTENANCE" || bus.status === "INACTIVE")) {
      return NextResponse.json(
        { success: false, status: "VEHICLE_UNAVAILABLE", message: `VEHICLE UNDER MAINTENANCE: Bus ${bus.bus_number} is currently marked ${bus.status}.` },
        { status: 400 }
      );
    }

    // Check bus occupancy vs capacity
    const { count: currentBoardedCount } = await supabaseAdmin
      .from("attendance_records")
      .select("*", { count: "exact", head: true })
      .eq("trip_id", tripId)
      .eq("status", "BOARDED");

    if (bus && (currentBoardedCount || 0) >= bus.capacity) {
      // In the future, we could prompt the conductor to override and issue a standing pass.
      return NextResponse.json(
        { success: false, status: "CAPACITY_FULL", message: `SEAT CAPACITY REACHED: Bus ${bus.bus_number} is full (${bus.capacity}/${bus.capacity}).` },
        { status: 400 }
      );
    }

    // ─────────────────────────────────────────────────────────────
    // 5. CRITICAL BUSINESS RULE: CLASS-TIME BUS ENTRY RESTRICTION
    // ─────────────────────────────────────────────────────────────
    const isLeavingCampus = isLeavingCampusTrip(shiftDirection, null);

    if (isLeavingCampus && student.class_id) {
      const currentDay = getDayOfWeekIST().toUpperCase();
      const currentTimeStr = getCurrentTimeIST(true);

      const { data: schedule } = await supabaseAdmin
        .from("class_shift_schedules")
        .select("*, outgoing_shift:shifts!outgoing_shift_id(*)")
        .eq("class_id", student.class_id)
        .eq("day_of_week", currentDay)
        .maybeSingle();

      if (schedule && !schedule.is_today_off && schedule.outgoing_shift) {
        const shiftStart = schedule.outgoing_shift.start_time;

        if (currentTimeStr < shiftStart) {
          // Leaving before the class's ride home is allowed only with a booking on THIS run.
          // An approved leave-early request creates that booking (review_early_departure);
          // a request for another bus or another day does not count.
          const { data: bookingOnThisRun } = await supabaseAdmin
            .from("bus_reservations")
            .select("id")
            .eq("student_id", student.id)
            .eq("trip_id", tripId)
            .in("status", ["ASSIGNED", "SEAT_SELECTED", "BOARDED"])
            .limit(1);

          if (!bookingOnThisRun || bookingOnThisRun.length === 0) {
            // Audit log
            try {
              await writeAudit(actorFromSession(session), {
                action: "BOARDING_DENIED_SCHEDULED_CLASS",
                entity: "BoardingScan",
                entityId: tripId,
                reason: `Departure before scheduled outgoing shift (${shiftStart.substring(0, 5)}) without a booking on this run.`,
                oldValue: { status: "PENDING" },
                newValue: { status: "DENIED", class: student.class_name, studentId: student.id, studentName: student.full_name ?? null },
              });
            } catch (auditErr) {
              console.error("[AUDIT_FAIL] BOARDING_DENIED audit log failed:", auditErr);
            }

            // notifications.user_id is users.id; commuter accounts only.
            const [deniedUserId] = await studentRecipientUserIds([student.id], COMMUTER_ROLES);
            if (deniedUserId) await supabaseAdmin.from("notifications").insert({
              user_id: deniedUserId,
              title: "❌ Bus Boarding Denied",
              message: `You cannot board the campus bus right now because your scheduled outgoing shift starts at ${shiftStart.substring(0, 5)}. To leave early, ask your teacher in My Commute → Need to leave early?`,
              type: "BOARDING",
              is_read: false,
            });

            return NextResponse.json(
              {
                success: false,
                status: "CLASS_RESTRICTION",
                code: "ACTIVE_CLASS_RESTRICTION",
                message: `❌ BOARDING DENIED: Your class outgoing departure shift starts at ${shiftStart.substring(0, 5)}. The student needs an approved leave-early request for this bus.`,
                reason: `Departure before scheduled outgoing shift (${shiftStart.substring(0, 5)}) without a booking on this run.`,
                studentName: student.full_name,
                className: student.class_name,
              },
              { status: 403 }
            );
          }
        }
      }
    }

    // ─────────────────────────────────────────────────────────────
    // 6. PREVIEW VERIFY vs CONFIRM BOARDING
    // ─────────────────────────────────────────────────────────────
    if (action === "PREVIEW_VERIFY") {
      return NextResponse.json({
        success: true,
        status: "READY_FOR_CONFIRMATION",
        message: `Pass verified for ${student.full_name}. Confirm identity against official passport photo.`,
        student: {
          id: student.id,
          fullName: student.full_name,
          studentIdCode: student.student_id_code || "",
          photoUrl: officialPhotoUrl,
          department: student.department,
          semester: student.semester,
          className: student.class_name,
          paymentStatus: student.payment_status,
        },
        booking: {
          bookingCode: isRoaming ? "ROAMING_PASS" : "ROUTE_PASS",
          passengerType: isRoaming ? "ROAMING" : "SEATED",
          seatNumber: todaysBooking?.seat || null,
        },
        passMethod: isDynamicPass ? "BACKUP_QR_PASS" : "MANUAL",
        bus: {
          busNumber: bus?.bus_number || "Campus Shuttle",
          capacity: bus?.capacity || 32,
          currentOccupancy: currentBoardedCount || 0,
        },
      });
    }

    const timestamp = new Date().toISOString();

    // 7a. Create verified attendance record with UNLOCKED status
    const attendanceId = createAttendanceId();
    const { error: attendanceInsertError } = await supabaseAdmin.from("attendance_records").insert({
      id: attendanceId,
      student_id: student.id,
      trip_id: tripId,
      bus_id: resolvedBusId,
      method: "QR_SCAN",
      status: "BOARDED",
      verified_by: conductorName,
      signature_token: `SIG-${Date.now().toString(36).toUpperCase()}`,
      notes: isDynamicPass
        ? `Bus pass · verified by ${conductorName} at ${new Date().toLocaleTimeString()}${isRoaming ? " (Roaming)" : ""}`
        : `Verified by ${conductorName} at ${new Date().toLocaleTimeString()} ${isRoaming ? "(Roaming)" : ""}`,
      timestamp,
      lock_status: "UNLOCKED",
      unlocked_by: "MANUAL_OVERRIDE",
      unlock_timestamp: timestamp,
    });

    if (attendanceInsertError) {
      console.error("[QR_ATTENDANCE] attendance insert failed:", attendanceInsertError.message);
      return NextResponse.json(
        { success: false, status: "ERROR", message: "Could not record attendance. Please retry the scan." },
        { status: 500 }
      );
    }

    // Update Smart Transit bus_reservations status to BOARDED and UNLOCKED
    try {
      const today = todayIst();
      // Only this run's booking (the student may have other bookings today, e.g. the ride home).
      await supabaseAdmin
        .from("bus_reservations")
        .update({
          status: "BOARDED",
          boarded_at: timestamp,
          lock_status: "UNLOCKED",
          unlocked_by: "MANUAL_OVERRIDE",
          unlock_timestamp: timestamp,
        })
        .eq("student_id", student.id)
        .eq("trip_id", tripId)
        .eq("reservation_date", today);

      const { cacheSet } = await import("@/lib/redis");
      await cacheSet(`attendance:lock:${student.id}:${today}`, {
        lockStatus: "UNLOCKED",
        unlockedBy: "MANUAL_OVERRIDE",
        busId: resolvedBusId,
        tripId,
        timestamp,
        method: "QR_SCAN",
      }, 86400);
    } catch (e) {
      console.warn("[QR_ATTENDANCE] Could not update bus_reservations:", e);
    }

    // 7b. Record Audit Log (AWAITED — security-critical attendance verification)
    try {
      await writeAudit(actorFromSession(session), {
        action: "PASSENGER_BOARDED_SUCCESS",
        entity: "AttendanceRecord",
        entityId: attendanceId,
        reason: isDynamicPass
          ? `Bus pass verified by ${session.role} ${conductorName}.`
          : `QR scan verified by ${session.role} ${conductorName}.`,
        oldValue: { status: "PENDING" },
        newValue: { status: "BOARDED", tripId: tripId, isRoaming, studentId: student.id, studentName: student.full_name ?? null },
      });
    } catch (auditErr) {
      console.error("[AUDIT_FAIL] PASSENGER_BOARDED_SUCCESS audit log failed:", auditErr);
    }

    // 7c. In-app notification after the response (UX only). users.id of commuter accounts only.
    waitUntil(
      studentRecipientUserIds([student.id], COMMUTER_ROLES)
        .then(async ([riderUserId]) => {
          if (!riderUserId) return;
          await supabaseAdmin.from("notifications").insert({
            user_id: riderUserId,
            title: "Boarding Verified ✓",
            message: `Your bus pass was scanned. Welcome aboard ${bus?.bus_number ? `Bus ${bus.bus_number}` : "the campus bus"}!`,
            type: "BOARDING",
            is_read: false,
          });
        })
        .catch(() => console.warn("[scan] boarding notification failed"))
    );

    const newOccupancy = (currentBoardedCount || 0) + 1;

    return NextResponse.json(
      {
        success: true,
        status: "APPROVED",
        message: isRoaming 
          ? `⚠️ ROAMING APPROVED: ${student.full_name} is not assigned to this route but has been boarded.`
          : `✓ BOARDING APPROVED: ${student.full_name} checked in successfully!`,
        student: {
          id: student.id,
          fullName: student.full_name,
          studentIdCode: student.student_id_code || "",
          photoUrl: officialPhotoUrl,
          className: student.class_name,
        },
        booking: {
          bookingCode: isRoaming ? "ROAMING_PASS" : "ROUTE_PASS",
          passengerType: isRoaming ? "ROAMING" : "SEATED",
          seatNumber: todaysBooking?.seat || null,
        },
        bus: { busNumber: bus?.bus_number || null },
        occupancy: {
          current: newOccupancy,
          capacity: bus?.capacity || 32,
          occupancyRatePercent: Math.round((newOccupancy / (bus?.capacity || 32)) * 100),
        },
        timestamp,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "private, no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (error: any) {
    console.error("Boarding Scan API Exception:", error);
    return NextResponse.json(
      { success: false, status: "SERVER_ERROR", message: error.message || "Internal server error." },
      { status: 500 }
    );
  }
}

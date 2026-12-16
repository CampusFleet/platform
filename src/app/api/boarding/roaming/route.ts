import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheGet, cacheSet, cacheDel } from "@/lib/redis";
import { createAttendanceId } from "@/lib/id";
import { getSessionFromRequest } from "@/lib/jwt";
import { isSafeId } from "@/lib/security/safe-id";
import { isManageRole } from "@/lib/security/actor";
import { actorFromSession, crewBusAccess, tripBusId } from "@/lib/boarding/roll-call-access";
import { getActiveRollCall, isRollCallError, remindRollCall, startRollCall } from "@/lib/boarding/roll-call";
import { pickRoamingBooking } from "@/lib/boarding/roaming";
import { actorFromSession as auditActor, writeAudit } from "@/lib/audit/log";
import { getTodayIST } from "@/lib/time-manager";
import { studentRecipientUserIds, COMMUTER_ROLES } from "@/lib/notifications/recipients";
// Roll call rings again for up to a minute after the response (src/lib/push/ring.ts).
export const maxDuration = 90;

/**
 * Digital Seat-Hold, Campus Roaming & Bus Departure Recall API
 * Pure Database Persistence — Zero Hardcoded State.
 * Same-bus rule (GET and POST): conductors / drivers only see and act on the bus they crew today (crewsBusToday);
 * managers any bus; students only their own booking. Bookings looked up by student are today's (IST) only.
 * CHECK_IN_ROAMING by studentId needs the tripId and picks today's booking on that trip (pickRoamingBooking).
 * TRIGGER_DEPARTURE_ALERT also starts (or reminds) the roll call. Audit rows: writeAudit with the session actor.
 */

const CREW_ACTION_ROLES = ["conductor", "driver", "transport_admin", "transport_manager"];
const RIDER_ACTIONS = ["CONFIRM_ONBOARD", "RUNNING_TO_BUS"];
const optId = (v: unknown) => (v == null || v === "" ? undefined : isSafeId(v) ? v : null);

const NO_STORE = { "Cache-Control": "private, no-store" };
const STUDENT_ID_TTL_S = 300;
const STUDENT_ID_MISSING_TTL_S = 15;
const STUDENT_TRIP_TTL_S = 20;
const ROAMING_TRIP_TTL_S = 25;
const ROAMING_TRIP_MISSING_TTL_S = 15;

// Singleflight coalescing for non-personal trip snapshots within one Node instance.
const roamingTripInflight = new Map<string, Promise<any>>();

const studentIdKey = (userId: string) => `roaming:student-id:${userId}`;
const studentTripKey = (studentId: string, day: string) => `roaming:student-trip:${studentId}:${day}`;
const roamingTripKey = (tripId: string) => `roaming:trip:${tripId}`;

async function loadStudentIdCached(userId: string): Promise<string | null> {
  const key = studentIdKey(userId);
  const cached = await Promise.resolve(cacheGet<{ studentId: string | null }>(key)).catch(() => null);
  if (cached && typeof cached === "object" && "studentId" in cached) return cached.studentId;
  const { data } = await supabaseAdmin.from("students").select("id").eq("user_id", userId).maybeSingle();
  const id = data?.id ?? null;
  await Promise.resolve(cacheSet(key, { studentId: id }, id ? STUDENT_ID_TTL_S : STUDENT_ID_MISSING_TTL_S)).catch(() => false);
  return id;
}

async function loadStudentTripCached(studentId: string, today: string): Promise<string | null> {
  const key = studentTripKey(studentId, today);
  const cached = await Promise.resolve(cacheGet<{ tripId: string | null }>(key)).catch(() => null);
  if (cached && typeof cached === "object" && "tripId" in cached) return cached.tripId;
  const { data: bData } = await supabaseAdmin
    .from("bus_reservations")
    .select("trip_id")
    .eq("student_id", studentId)
    .eq("reservation_date", today)
    .in("status", ["CONFIRMED", "BOARDED"])
    .order("created_at", { ascending: false })
    .limit(1);
  const resolved = bData && bData.length > 0 ? bData[0].trip_id ?? null : null;
  await Promise.resolve(cacheSet(key, { tripId: resolved }, STUDENT_TRIP_TTL_S)).catch(() => false);
  return resolved;
}

async function loadRoamingTripCached(tripId: string): Promise<any | null> {
  const key = roamingTripKey(tripId);
  const cached = await Promise.resolve(cacheGet<any>(key)).catch(() => null);
  if (cached && typeof cached === "object") {
    return cached.missing ? null : cached;
  }
  const pending = roamingTripInflight.get(tripId);
  if (pending) return pending;

  const task = (async () => {
    const [{ data: tripData }, { data: tripBookings }, { data: activeAlerts }] = await Promise.all([
      supabaseAdmin.from("trips").select("*, bus:buses(*)").eq("id", tripId).single(),
      supabaseAdmin
        .from("bus_reservations")
        .select("id, student_id, chosen_seat, status, roaming_status, running_grace_until, boarded_at")
        .eq("trip_id", tripId)
        .neq("status", "CANCELLED"),
      supabaseAdmin
        .from("bus_departure_alerts")
        .select("*")
        .eq("trip_id", tripId)
        .eq("status", "ACTIVE")
        .order("triggered_at", { ascending: false })
        .limit(1),
    ]);
    if (!tripData) {
      await Promise.resolve(cacheSet(key, { missing: true }, ROAMING_TRIP_MISSING_TTL_S)).catch(() => false);
      return null;
    }
    const bookingsList = (tripBookings || []).map((r) => ({ ...r, seat_number: r.chosen_seat }));
    const data = {
      trip: {
        id: tripId,
        tripCode: tripData.trip_code,
        status: tripData.status,
        busId: tripData.bus_id,
        busNumber: tripData.bus?.bus_number ?? null,
        registrationNo: tripData.bus?.registration_no || "",
        capacity: tripData.bus?.capacity || 40,
        departureTime: tripData.departure_time,
      },
      bookingsList,
      activeAlert: activeAlerts && activeAlerts.length > 0 ? activeAlerts[0] : null,
    };
    await Promise.resolve(cacheSet(key, data, ROAMING_TRIP_TTL_S)).catch(() => false);
    return data;
  })().finally(() => {
    roamingTripInflight.delete(tripId);
  });

  roamingTripInflight.set(tripId, task);
  return task;
}

export async function GET(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ success: false, message: "Authentication required." }, { status: 401 });
    }
    const isCrew = CREW_ACTION_ROLES.includes(session.role);
    const isManager = isManageRole(session.role);

    const { searchParams } = new URL(req.url);
    let tripId = searchParams.get("tripId");
    let studentId = searchParams.get("studentId");
    const busId = searchParams.get("busId");
    if ((tripId && !isSafeId(tripId)) || (studentId && !isSafeId(studentId)) || (busId && !/^\d{1,9}$/.test(busId))) {
      return NextResponse.json({ success: false, message: "Invalid request." }, { status: 400 });
    }

    const today = getTodayIST();

    // Riders only ever see their own booking; the trip is derived from it, never from the query.
    if (!isCrew) {
      const ownStudentId = await loadStudentIdCached(session.userId);
      if (!ownStudentId) {
        return NextResponse.json({ success: true, activeAlert: null, studentBooking: null, fullness: null }, { headers: NO_STORE });
      }
      studentId = ownStudentId;
      tripId = null;
    }

    if (!tripId && !studentId && !busId) {
      return NextResponse.json(
        { success: false, message: "tripId, busId, or studentId is required" },
        { status: 400 }
      );
    }

    let resolvedTripId = tripId;
    
    // Find the student's trip of today (IST); never a booking of another day.
    if (!resolvedTripId && studentId) {
      resolvedTripId = await loadStudentTripCached(studentId, today);
    }

    // Conductor / driver: only the bus they crew today (same rule as POST).
    if (isCrew && !isManager) {
      const scopeBus = resolvedTripId ? (await tripBusId(resolvedTripId)).busId : busId ? Number(busId) : null;
      const access = await crewBusAccess(session, scopeBus);
      if (!access.ok) return NextResponse.json({ success: false, message: access.error, error: access.error }, { status: access.status });
    }

    if (!resolvedTripId) {
      return NextResponse.json({ success: true, activeAlert: null, studentBooking: null, fullness: null }, { headers: NO_STORE });
    }

    const cachedData = await loadRoamingTripCached(resolvedTripId);
    if (!cachedData) {
      return NextResponse.json({ success: true, activeAlert: null, studentBooking: null, fullness: null }, { headers: NO_STORE });
    }

    const { trip, bookingsList, activeAlert } = cachedData;

    const totalBooked = bookingsList.length;
    const roamingCount = bookingsList.filter((b: any) => b.roaming_status === "ROAMING" || (!b.roaming_status && b.status === "BOARDED")).length;
    const onboardConfirmedCount = bookingsList.filter((b: any) => b.roaming_status === "ONBOARD_CONFIRMED").length;
    const runningCount = bookingsList.filter((b: any) => b.roaming_status === "RUNNING_TO_BUS").length;
    const pendingCount = bookingsList.filter((b: any) => !b.roaming_status || b.roaming_status === "CONFIRMED").length;

    const totalClaimedSeats = roamingCount + onboardConfirmedCount + runningCount;
    const isBusFull = totalClaimedSeats >= trip.capacity;
    const seatsRemaining = Math.max(0, trip.capacity - totalClaimedSeats);
    const fullnessPercentage = Math.min(100, Math.round((totalClaimedSeats / trip.capacity) * 100));

    let studentBooking = null;
    if (studentId) {
      const sb = bookingsList.find((b: any) => b.student_id === studentId);
      if (sb) {
        studentBooking = {
          id: sb.id,
          seatNumber: sb.seat_number,
          status: sb.status,
          roamingStatus: sb.roaming_status || (sb.status === "BOARDED" ? "ROAMING" : "CONFIRMED"),
          runningGraceUntil: sb.running_grace_until,
          boardedAt: sb.boarded_at,
        };
      }
    }

    // AGENTS.md: trip_code is internal-only.
    const { tripCode, ...publicTrip } = trip;

    return NextResponse.json({
      success: true,
      trip: isCrew ? trip : publicTrip,
      fullness: {
        totalCapacity: trip.capacity,
        totalBooked,
        totalClaimedSeats,
        seatsRemaining,
        fullnessPercentage,
        isBusFull,
        roamingCount,
        onboardConfirmedCount,
        runningCount,
        pendingCount,
      },
      studentBooking,
      activeAlert: activeAlert ? {
        id: activeAlert.id,
        alertType: activeAlert.alert_type,
        message: activeAlert.message,
        triggeredAt: activeAlert.triggered_at,
        triggeredBy: activeAlert.triggered_by,
        status: activeAlert.status,
      } : null,
    }, { headers: NO_STORE });
  } catch (error: any) {
    console.error("Error fetching roaming fullness:", error);
    return NextResponse.json({ success: false, message: error.message }, { status: 500 });
  }
}


export async function POST(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ success: false, message: "Authentication required." }, { status: 401 });
    }
    const body = (await req.json().catch(() => null)) || {};
    const action = typeof body.action === "string" ? body.action : "";
    const message = typeof body.message === "string" ? body.message.slice(0, 500) : undefined;
    let tripId = optId(body.tripId);
    let bookingId = optId(body.bookingId);
    let studentId = optId(body.studentId);
    if (tripId === null || bookingId === null || studentId === null) {
      return NextResponse.json({ success: false, message: "Invalid request." }, { status: 400 });
    }
    const isCrew = CREW_ACTION_ROLES.includes(session.role);
    const isManager = isManageRole(session.role);
    const forbidden = (error: string, status = 403) => NextResponse.json({ success: false, message: error, error }, { status });

    // Check-in by student: today's (IST) booking on this trip, never another day's.
    if (isCrew && action === "CHECK_IN_ROAMING" && !bookingId && studentId) {
      if (!tripId) return NextResponse.json({ success: false, message: "tripId is required to check in a student." }, { status: 400 });
      const { data: trip } = await supabaseAdmin.from("trips").select("id, bus_id, shift_id").eq("id", tripId).maybeSingle();
      if (!trip) return forbidden("Trip not found.", 404);
      const { data: rows } = await supabaseAdmin
        .from("bus_reservations")
        .select("id, trip_id, bus_id, shift_id, reservation_date, status")
        .eq("student_id", studentId)
        .eq("reservation_date", getTodayIST())
        .eq("status", "CONFIRMED");
      const picked = pickRoamingBooking((rows || []) as any[], trip as any, getTodayIST());
      if (!picked) return forbidden("This student has no confirmed booking today on this bus and shift.", 404);
      bookingId = picked.id;
    }

    if (!isCrew) {
      // Riders may only answer the departure alarm for themselves, on their own checked-in booking.
      if (!RIDER_ACTIONS.includes(action)) {
        return NextResponse.json({ success: false, message: "Forbidden." }, { status: 403 });
      }
      const { data: ownStudent } = await supabaseAdmin
        .from("students")
        .select("id")
        .eq("user_id", session.userId)
        .maybeSingle();
      if (!ownStudent?.id) {
        return NextResponse.json({ success: false, message: "No student profile for this account." }, { status: 404 });
      }
      studentId = ownStudent.id;
      let own = supabaseAdmin.from("bus_reservations").select("id, trip_id").eq("student_id", ownStudent.id).eq("status", "BOARDED");
      if (bookingId) own = own.eq("id", bookingId);
      if (tripId) own = own.eq("trip_id", tripId);
      const { data: ownBookings } = await own.order("created_at", { ascending: false }).limit(1);
      const mine = (ownBookings || [])[0];
      if (!mine?.id) return forbidden("No checked-in booking found for you.", 404);
      bookingId = mine.id;
      tripId = mine.trip_id || tripId;
    } else if (!isManager) {
      // Conductor / driver: only the bus they crew today.
      let busId: number | null = null;
      if (action === "TRIGGER_DEPARTURE_ALERT" || action === "DISMISS_ALERT") {
        if (!tripId) return NextResponse.json({ success: false, message: "tripId is required" }, { status: 400 });
        const t = await tripBusId(tripId);
        if (!t.found) return forbidden("Trip not found.", 404);
        busId = t.busId;
      } else {
        if (!bookingId && !studentId) {
          return NextResponse.json({ success: false, message: "bookingId or studentId is required" }, { status: 400 });
        }
        let q = supabaseAdmin.from("bus_reservations").select("id, bus_id, trip_id");
        q = bookingId ? q.eq("id", bookingId) : q.eq("student_id", studentId!).eq("status", action === "CHECK_IN_ROAMING" ? "CONFIRMED" : "BOARDED");
        const { data: found } = await q.limit(1);
        const b = (found || [])[0];
        if (!b) return forbidden("Booking not found for student", 404);
        bookingId = b.id;
        busId = b.bus_id != null ? Number(b.bus_id) : b.trip_id ? (await tripBusId(b.trip_id)).busId : null;
      }
      const access = await crewBusAccess(session, busId);
      if (!access.ok) return forbidden(access.error, access.status);
    }
    // Who triggered crew actions comes from the session, not the request body.
    const conductorName = isCrew ? session.fullName || session.email : "Commuter";

    const timestamp = new Date().toISOString();
    const invalidateTrip = async (id: string) => { if (id) await Promise.resolve(cacheDel(roamingTripKey(id))).catch(() => false); };
    const invalidateStudentTrip = async (sid: string) => { if (sid) await Promise.resolve(cacheDel(studentTripKey(sid, getTodayIST()))).catch(() => false); };

    // ─────────────────────────────────────────────────────────────
    // 1. CONDUCTOR SCANS / MARKS STUDENT: SEAT-HOLD & ROAMING
    // ─────────────────────────────────────────────────────────────
    if (action === "CHECK_IN_ROAMING") {
      if (!bookingId && !studentId) {
        return NextResponse.json(
          { success: false, message: "bookingId or studentId is required" },
          { status: 400 }
        );
      }

      let query = supabaseAdmin.from("bus_reservations").select("*");
      if (bookingId) query = query.eq("id", bookingId);
      else if (studentId) query = query.eq("student_id", studentId).eq("status", "CONFIRMED");

      const { data: bookingsFound, error: bErr } = await query.limit(1);
      if (bErr || !bookingsFound || bookingsFound.length === 0) {
        return NextResponse.json(
          { success: false, message: "Booking not found for student" },
          { status: 404 }
        );
      }

      const targetBooking = bookingsFound[0];
      const resolvedTripId = tripId || targetBooking.trip_id;

      // Update reservation to ROAMING seat-hold
      await supabaseAdmin
        .from("bus_reservations")
        .update({
          status: "BOARDED",
          roaming_status: "ROAMING",
          boarded_at: timestamp,
        })
        .eq("id", targetBooking.id);

      // Record attendance
      const attendanceId = createAttendanceId();
      await supabaseAdmin.from("attendance_records").insert({
        id: attendanceId,
        student_id: targetBooking.student_id,
        reservation_id: targetBooking.id,
        trip_id: resolvedTripId,
        method: "QR_SCAN",
        status: "BOARDED",
        verified_by: conductorName,
        signature_token: `ROAM-${Date.now().toString(36).toUpperCase()}`,
        notes: `Digital Seat-Hold verified by ${conductorName}. Student roaming campus permitted. Seat: ${targetBooking.seat_number || "Reserved"}`,
        timestamp,
      });

      if (tripId) await invalidateTrip(tripId);
      await invalidateStudentTrip(targetBooking.student_id);
      await writeAudit(auditActor(session), {
        action: "SEAT_HOLD_ROAMING_CHECKIN",
        entity: "Booking",
        entityId: targetBooking.id,
        reason: `Seat ${targetBooking.chosen_seat || "Held"} secured by ${conductorName}. Student free to roam campus until departure alarm.`,
        oldValue: { status: targetBooking.status, roamingStatus: targetBooking.roaming_status, studentId: targetBooking.student_id },
        newValue: { status: "BOARDED", roamingStatus: "ROAMING", studentId: targetBooking.student_id },
      });

      // Notify the rider (users.id, commuter accounts only: staff accounts never get commuter messages).
      const [riderUserId] = await studentRecipientUserIds([targetBooking.student_id], COMMUTER_ROLES);
      if (riderUserId) await supabaseAdmin.from("notifications").insert({
        user_id: riderUserId,
        title: "Seat Secured! Roam in Campus 🎒",
        message: `Your seat (${targetBooking.seat_number || "Reserved"}) is officially held in the manifest. You can freely roam the campus. We'll ring your device when the bus is full or ready to roll!`,
        type: "BOARDING",
        is_read: false,
      });

      // Auto-check if bus is now full
      const { data: tripData } = await supabaseAdmin.from("trips").select("*, bus:buses(*)").eq("id", resolvedTripId).single();
      const busCap = tripData?.bus?.capacity || 40;
      const { data: currentBoarded } = await supabaseAdmin
        .from("bus_reservations")
        .select("id")
        .eq("trip_id", resolvedTripId)
        .eq("status", "BOARDED");

      const totalClaimed = (currentBoarded || []).length;
      let alertTriggered = false;

      // When all seats are claimed, automatically broadcast bus-full alert!
      if (totalClaimed >= busCap) {
        const alertId = `alert-full-${Date.now()}`;
        await supabaseAdmin.from("bus_departure_alerts").insert({
          id: alertId,
          trip_id: resolvedTripId,
          bus_id: tripData?.bus_id,
          alert_type: "BUS_FULL",
          message: `🚨 Bus ${tripData?.bus?.bus_number || "Campus Shuttle"} is 100% FULL (${totalClaimed}/${busCap} seats held). Preparing for immediate departure!`,
          triggered_at: timestamp,
          triggered_by: "AUTOMATED_CAPACITY_ENGINE",
          status: "ACTIVE",
        });
        alertTriggered = true;
      }

      await invalidateTrip(resolvedTripId);
      return NextResponse.json({
        success: true,
        status: "ROAMING",
        message: `Seat ${targetBooking.chosen_seat || "Held"} digitally registered! Student is free to roam campus.`,
        bookingId: targetBooking.id,
        seatNumber: targetBooking.chosen_seat,
        totalClaimed,
        capacity: busCap,
        isBusFull: totalClaimed >= busCap,
        alertTriggered,
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 2. STUDENT CONFIRMS ONBOARD ("Yes, I am in the bus")
    // ─────────────────────────────────────────────────────────────
    if (action === "CONFIRM_ONBOARD") {
      if (!bookingId && !studentId) {
        return NextResponse.json(
          { success: false, message: "bookingId or studentId is required" },
          { status: 400 }
        );
      }

      let query = supabaseAdmin.from("bus_reservations").update({
        roaming_status: "ONBOARD_CONFIRMED",
      });

      if (bookingId) query = query.eq("id", bookingId);
      else if (studentId) query = query.eq("student_id", studentId).eq("status", "BOARDED");

      await query;

      if (tripId) await invalidateTrip(tripId);
      await writeAudit(auditActor(session), {
        action: "ONBOARD_CONFIRMED_BY_STUDENT",
        entity: "Booking",
        entityId: bookingId || "N/A",
        reason: "Student responded 'Yes, I am already in the bus' to departure alarm. Alarm silenced.",
        newValue: { roamingStatus: "ONBOARD_CONFIRMED" },
      });

      return NextResponse.json({
        success: true,
        status: "ONBOARD_CONFIRMED",
        message: "✓ Onboard verified! Have a safe and pleasant journey.",
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 3. STUDENT RUNNING TO BUS ("Running to bus, hold 2 mins")
    // ─────────────────────────────────────────────────────────────
    if (action === "RUNNING_TO_BUS") {
      if (!bookingId && !studentId) {
        return NextResponse.json(
          { success: false, message: "bookingId or studentId is required" },
          { status: 400 }
        );
      }

      // 2-minute grace period
      const graceTime = new Date(Date.now() + 2 * 60 * 1000).toISOString();

      let query = supabaseAdmin.from("bus_reservations").update({
        roaming_status: "RUNNING_TO_BUS",
        running_grace_until: graceTime,
      });

      if (bookingId) query = query.eq("id", bookingId);
      else if (studentId) query = query.eq("student_id", studentId).eq("status", "BOARDED");

      await query;

      if (tripId) await invalidateTrip(tripId);
      await writeAudit(auditActor(session), {
        action: "STUDENT_RUNNING_TO_BUS",
        entity: "Booking",
        entityId: bookingId || "N/A",
        reason: "Student signalled 'Running to bus'. 2-minute departure hold granted.",
        newValue: { roamingStatus: "RUNNING_TO_BUS", runningGraceUntil: graceTime },
      });

      if (tripId) await invalidateTrip(tripId);
      return NextResponse.json({
        success: true,
        status: "RUNNING_TO_BUS",
        graceUntil: graceTime,
        message: "Conductor alerted! You have 2 minutes to board. Sprint safely!",
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 4. TRIGGER DEPARTURE RECALL ALERT (Conductor / System Broadcast)
    // ─────────────────────────────────────────────────────────────
    if (action === "TRIGGER_DEPARTURE_ALERT") {
      if (!tripId) {
        return NextResponse.json({ success: false, message: "tripId is required" }, { status: 400 });
      }

      // Fetch trip details to ensure relational consistency (ACID: Consistency)
      const { data: tripData } = await supabaseAdmin
        .from("trips")
        .select("id, bus_id, bus:buses(bus_number)")
        .eq("id", tripId)
        .single();

      // Deactivate any previous alerts for this trip (ACID: Isolation)
      await supabaseAdmin
        .from("bus_departure_alerts")
        .update({ status: "RESOLVED" })
        .eq("trip_id", tripId)
        .eq("status", "ACTIVE");

      const alertId = `alert-recall-${Date.now()}`;
      const busLabel = (tripData?.bus as any)?.bus_number || "Campus Shuttle";
      const alertMsg = message || `🚨 Bus ${busLabel} is preparing for immediate departure! Please return and confirm if you are onboard.`;

      // Persist to relational database (ACID: Durability)
      await supabaseAdmin.from("bus_departure_alerts").insert({
        id: alertId,
        trip_id: tripId,
        bus_id: tripData?.bus_id || null,
        alert_type: "MANUAL_RECALL",
        message: alertMsg,
        triggered_at: timestamp,
        triggered_by: conductorName,
        status: "ACTIVE",
      });

      await invalidateTrip(tripId);
      // The alarm is now the roll call: start it, or remind if one is open. The roll call sends the
      // in-app notification and Web Push to the right users (it replaced the old per-student insert).
      let rollCall: { id: string; round: number; asked: number } | null = null;
      let rollCallNote = "";
      try {
        const actor = actorFromSession(session);
        if (await getActiveRollCall(tripId)) {
          const r = await remindRollCall(tripId, actor);
          rollCall = { id: r.rollCall.id, round: r.rollCall.round, asked: r.reminded };
        } else {
          const r = await startRollCall(tripId, actor);
          rollCall = { id: r.rollCall.id, round: r.rollCall.round, asked: r.recipients - r.preAnswered };
        }
      } catch (e) {
        rollCallNote = isRollCallError(e) ? e.message : "Roll call could not be sent.";
        if (!isRollCallError(e)) console.warn("[roaming] roll call:", (e as Error).message);
      }
      const tripBookings = rollCall ? Array.from({ length: rollCall.asked }) : [];

      await writeAudit(auditActor(session), {
        action: "BUS_DEPARTURE_ALERT_TRIGGERED",
        entity: "Trip",
        entityId: tripId,
        reason: `Departure recall alarm broadcasted to ${(tripBookings || []).length} passengers on ${busLabel}.`,
        newValue: { alertId, status: "ACTIVE", triggeredAt: timestamp, message: alertMsg },
      });

      return NextResponse.json({
        success: true,
        alertId,
        rollCallId: rollCall?.id ?? null,
        rollCallRound: rollCall?.round ?? null,
        message: rollCall
          ? `Roll call sent to ${tripBookings.length} students.`
          : `Departure alarm is on. ${rollCallNote}`.trim(),
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 5. DISMISS / RESOLVE ALERT
    // ─────────────────────────────────────────────────────────────
    if (action === "DISMISS_ALERT") {
      if (!tripId) {
        return NextResponse.json({ success: false, message: "tripId is required" }, { status: 400 });
      }

      await supabaseAdmin
        .from("bus_departure_alerts")
        .update({ status: "RESOLVED" })
        .eq("trip_id", tripId)
        .eq("status", "ACTIVE");

      await invalidateTrip(tripId);

      await writeAudit(auditActor(session), {
        action: "BUS_DEPARTURE_ALERT_DISMISSED",
        entity: "Trip",
        entityId: tripId,
        reason: `${conductorName} dismissed and resolved departure recall alarm.`,
        newValue: { status: "RESOLVED", resolvedAt: timestamp },
      });

      return NextResponse.json({
        success: true,
        message: "Departure alert resolved.",
      });
    }

    return NextResponse.json({ success: false, message: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    console.error("Error in roaming action:", error);
    return NextResponse.json(
      { success: false, message: error.message || "Failed to process request" },
      { status: 500 }
    );
  }
}

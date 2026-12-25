import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { issueStudentPass } from "@/lib/security/student-pass";
import { passColourFeed } from "@/lib/boarding/pass-colour";
import { minutesOf, pickPassBooking, shiftEndMin } from "@/lib/trips/auto-run";
import { pendingReservationIds } from "@/lib/fares/pending-ride";

/** Today's assigned bus for the pass: bus number, seat and shift name only (never the run id). */
async function assignedBus(studentId: string): Promise<{ busNumber: number | null; shiftName: string | null; seatNumber: string | null } | null> {
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  const today = ist.toISOString().slice(0, 10);
  const nowMin = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const { data } = await supabaseAdmin
    .from("bus_reservations")
    .select("id, bus_id, trip_id, shift_id, status, chosen_seat, shifts(name, start_time, end_time), trips(title, departure_time, arrival_time, trip_kind), buses(bus_number)")
    .eq("student_id", studentId)
    .eq("reservation_date", today);
  const rows = ((data || []) as any[]).map((b) => {
    const startMin = minutesOf(b.shifts?.start_time || b.trips?.departure_time);
    return {
      id: String(b.id),
      busId: b.bus_id == null ? null : Number(b.bus_id),
      tripId: null,
      shiftId: b.shift_id ?? null,
      status: String(b.status),
      startMin,
      endMin: startMin == null ? null : shiftEndMin(startMin, b.shifts?.end_time || b.trips?.arrival_time),
      busNumber: b.buses?.bus_number ?? null,
      seatNumber: (b.chosen_seat as string | null) ?? null,
      shiftName: b.shifts?.name ?? b.trips?.title ?? (b.trips?.trip_kind === "INTER_CAMPUS" ? "Inter-campus shuttle" : null),
    };
  });
  // Pay per trip: a ride waiting for payment shows no bus on the pass.
  const pending = await pendingReservationIds(studentId, rows.map((r) => r.id));
  const pick = pickPassBooking(rows.filter((r) => !pending.has(r.id)), nowMin);
  return pick ? { busNumber: pick.busNumber, shiftName: pick.shiftName, seatNumber: pick.seatNumber } : null;
}

export const dynamic = "force-dynamic";

/**
 * GET /api/students/pass-token
 * Issues the signed, minute-rotating bus pass token for the logged-in student, plus the next 180 seconds of
 * the shared pass colours (`colours`: { serverNow, from, colours }) for the per-second colour check.
 * The pass is a permanent backup (staff scan it); it is not gated by the boarding-method settings.
 * The student ID always comes from the session, never from the request.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }

  const { data: student } = await supabaseAdmin
    .from("students")
    .select("id")
    .eq("user_id", session.userId)
    .maybeSingle();

  if (!student?.id) {
    return NextResponse.json({ success: false, error: "No student profile for this account." }, { status: 404 });
  }

  return NextResponse.json(
    { success: true, pass: issueStudentPass(student.id), colours: passColourFeed(), bus: await assignedBus(student.id).catch(() => null) },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}

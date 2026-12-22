import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { busOutsideScope } from "@/lib/security/campus-scope";
import { supabaseAdmin } from "@/lib/supabaseClient";

export const dynamic = "force-dynamic";

const db = supabaseAdmin as any;
const ACTIVE_STATUSES = ["BOARDED", "ALIGHTED", "ASSIGNED"];

/**
 * GET /api/transport-manager/seat-alerts/:id/seat?code=2A
 * Returns ONLY the name and photo URL of the student (or teacher) assigned to that seat
 * on the alert's trip. Manager-only, campus-scoped, never exposes trip_id or extra PII.
 */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }
  if (!/^[0-9a-f-]{36}$/i.test(params.id)) {
    return NextResponse.json({ success: false, error: "Invalid alert ID." }, { status: 400 });
  }
  const code = (req.nextUrl.searchParams.get("code") || "").trim().toUpperCase();
  if (!/^\d{1,2}[A-Z]$/.test(code)) {
    return NextResponse.json({ success: false, error: "Invalid seat code." }, { status: 400 });
  }

  const { data: alert } = await db
    .from("seat_check_alerts")
    .select("id, bus_id, trip_id")
    .eq("id", params.id)
    .maybeSingle();
  if (!alert) {
    return NextResponse.json({ success: false, error: "Seat alert not found." }, { status: 404 });
  }

  const outOfScope = await busOutsideScope(session, Number(alert.bus_id));
  if (outOfScope) return outOfScope;

  if (!alert.trip_id) {
    return NextResponse.json({ success: true, seat: code, occupant: null }, { headers: { "cache-control": "no-store" } });
  }
  const tripId = String(alert.trip_id);

  // 1. Student with chosen_seat = code on this trip
  let studentRow: { student_id: string; status: string } | null = null;
  const { data: byChosen } = await supabaseAdmin
    .from("bus_reservations")
    .select("student_id, status")
    .eq("trip_id", tripId)
    .eq("chosen_seat", code)
    .in("status", ACTIVE_STATUSES)
    .limit(5);
  if (byChosen?.length) {
    studentRow =
      byChosen.find((r) => r.status === "BOARDED") ??
      byChosen.find((r) => r.status === "ALIGHTED") ??
      byChosen[0];
  } else {
    // Fallback: auto-assigned seat when no chosen seat is set
    const { data: byAuto } = await supabaseAdmin
      .from("bus_reservations")
      .select("student_id, status")
      .eq("trip_id", tripId)
      .is("chosen_seat", null)
      .eq("auto_assigned_seat", code)
      .in("status", ACTIVE_STATUSES)
      .limit(5);
    if (byAuto?.length) {
      studentRow =
        byAuto.find((r) => r.status === "BOARDED") ??
        byAuto.find((r) => r.status === "ALIGHTED") ??
        byAuto[0];
    }
  }

  if (studentRow) {
    const { data: student } = await supabaseAdmin
      .from("students")
      .select("id, full_name")
      .eq("id", studentRow.student_id)
      .maybeSingle();
    if (student) {
      return NextResponse.json(
        {
          success: true,
          seat: code,
          occupant: {
            name: student.full_name || "Name not set",
            photoUrl: `/api/biometrics/portrait/${encodeURIComponent(student.id)}`,
          },
        },
        { headers: { "cache-control": "no-store" } }
      );
    }
  }

  // 2. Teacher reservation on this seat
  const { data: teacherRes } = await db
    .from("teacher_reservations")
    .select("user_id, status")
    .eq("trip_id", tripId)
    .eq("chosen_seat", code)
    .in("status", ACTIVE_STATUSES)
    .limit(1)
    .maybeSingle();

  if (teacherRes?.user_id) {
    const { data: user } = await supabaseAdmin
      .from("users")
      .select("full_name, photo_url")
      .eq("id", String(teacherRes.user_id))
      .maybeSingle();
    const rawPhoto = user?.photo_url ?? null;
    const safePhoto =
      typeof rawPhoto === "string" && (rawPhoto.startsWith("https://") || rawPhoto.startsWith("data:image/"))
        ? rawPhoto
        : null;
    return NextResponse.json(
      {
        success: true,
        seat: code,
        occupant: {
          name: user?.full_name || "Name not set",
          photoUrl: safePhoto,
        },
      },
      { headers: { "cache-control": "no-store" } }
    );
  }

  return NextResponse.json({ success: true, seat: code, occupant: null }, { headers: { "cache-control": "no-store" } });
}

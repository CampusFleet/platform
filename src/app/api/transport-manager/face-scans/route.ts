import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { getCampusFleet } from "@/lib/security/campus-scope";
import { supabaseAdmin } from "@/lib/supabaseClient";

export const dynamic = "force-dynamic";

/**
 * GET /api/transport-manager/face-scans?limit=30
 * Latest student-initiated "I'm in front of the camera" check-ins recorded in attendance_records (att-buscam-*).
 * Manager-only, campus-scoped, never exposes raw trip_id/trip_code.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }
  const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 30) || 30));

  const [fleet, { data, error }] = await Promise.all([
    getCampusFleet(session),
    (supabaseAdmin as any)
      .from("attendance_records")
      .select("id, student_id, bus_id, verified_by, notes, timestamp, status, evidence_blob_key, evidence_purged_at, latitude, longitude")
      .like("id", "att-buscam-%")
      .order("timestamp", { ascending: false })
      .limit(limit),
  ]);

  if (error) {
    return NextResponse.json({ success: false, error: "Could not load face-camera scans." }, { status: 500 });
  }

  const rows = ((data || []) as any[]).filter((r) => fleet.busOk(r.bus_id != null ? Number(r.bus_id) : null));
  const studentIds = Array.from(new Set(rows.map((r) => r.student_id).filter(Boolean)));
  const busIds = Array.from(new Set(rows.map((r) => Number(r.bus_id)).filter((n) => Number.isInteger(n) && n > 0)));

  const [studentsRes, busesRes] = await Promise.all([
    studentIds.length
      ? supabaseAdmin.from("students").select("id, full_name").in("id", studentIds)
      : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
    busIds.length
      ? supabaseAdmin.from("buses").select("id, bus_number, registration_no").in("id", busIds)
      : Promise.resolve({ data: [] as { id: number; bus_number: number | null; registration_no: string | null }[] }),
  ]);

  const studentMap = new Map<string, string>();
  for (const s of studentsRes.data || []) studentMap.set(s.id, s.full_name || "Name not set");
  const busMap = new Map<number, { busNumber: number | null; registrationNo: string | null }>();
  for (const b of busesRes.data || []) busMap.set(Number(b.id), { busNumber: b.bus_number ?? null, registrationNo: b.registration_no ?? null });

  const scans = rows.map((r) => {
    const bus = r.bus_id != null ? busMap.get(Number(r.bus_id)) : undefined;
    const chMatch = typeof r.verified_by === "string" ? r.verified_by.match(/CH\d+/) : null;
    const distMatch = typeof r.notes === "string" ? r.notes.match(/distance\s+([0-9.]+)/i) : null;
    return {
      id: r.id,
      studentName: studentMap.get(r.student_id) || "Name not set",
      busId: r.bus_id != null ? Number(r.bus_id) : null,
      busNumber: bus?.busNumber ?? null,
      registrationNo: bus?.registrationNo ?? null,
      channel: chMatch ? chMatch[0] : null,
      distance: distMatch ? Number(distMatch[1]) : null,
      autoDetected: typeof r.verified_by === "string" && r.verified_by.includes("(auto)"),
      hasEvidence: Boolean(r.evidence_blob_key && !r.evidence_purged_at),
      latitude: r.latitude ?? null,
      longitude: r.longitude ?? null,
      status: r.status,
      timestamp: r.timestamp,
    };
  });

  return NextResponse.json({ success: true, scans }, { headers: { "cache-control": "no-store" } });
}

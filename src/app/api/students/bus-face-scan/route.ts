import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { resolveActingStudentId } from "@/lib/security/actor";
import { isBoardingMethodOn, methodDisabledBody } from "@/lib/attendance/server-policy";
import { scanStudentOnBus } from "@/lib/mdvr/bus-camera";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const Body = z.object({
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

/**
 * POST /api/students/bus-face-scan { latitude?, longitude? }
 * "Scan my face on the bus": the signed-in student stands in front of the bus camera; the server takes the picture
 * through Lagaam and matches only this student's face. Students only; identity from the session.
 * The campus Face ID switch is checked here; whether the booked bus is in the Face ID pilot is checked in
 * `scanStudentOnBus` (code NOT_PILOT).
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  if (session.role !== "student") return NextResponse.json({ success: false, error: "Only students can scan on the bus." }, { status: 403 });
  if (!(await isBoardingMethodOn("faceId", { userId: session.userId }))) return NextResponse.json(methodDisabledBody("faceId"), { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid location." }, { status: 400 });
  const { studentId } = await resolveActingStudentId(session, null);
  if (!studentId) return NextResponse.json({ success: false, error: "No student profile." }, { status: 404 });
  const r = await scanStudentOnBus(studentId, parsed.data);
  if (r.ok) return NextResponse.json({ success: true, ...r });
  return NextResponse.json({ success: false, code: r.code, error: r.message, retry: r.retry }, { status: r.code === "WAIT" ? 429 : 200 });
}

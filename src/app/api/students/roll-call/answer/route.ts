import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { getOwnStudentId } from "@/lib/security/actor";
import { isSafeId } from "@/lib/security/safe-id";
import { answerRollCall, isRollCallError } from "@/lib/boarding/roll-call";

export const dynamic = "force-dynamic";

const Body = z
  .object({
    rollCallId: z.string().refine(isSafeId),
    answer: z.enum(["IN_BUS", "COMING", "NOT_COMING"]),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    /** "Not coming today" frees the seat: the app asks first and sends true. */
    confirmNotComing: z.boolean().optional(),
  })
  .strict();

/** POST /api/students/roll-call/answer: the signed-in student answers their own roll call row. */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const { rollCallId, answer, latitude, longitude, confirmNotComing } = body.data;
  if (answer === "NOT_COMING" && confirmNotComing !== true) {
    return NextResponse.json({ success: false, error: "Please confirm that you are not coming today." }, { status: 400 });
  }
  const studentId = await getOwnStudentId(session.userId);
  if (!studentId) return NextResponse.json({ success: false, error: "No student profile for this account." }, { status: 403 });
  try {
    const result = await answerRollCall(studentId, rollCallId, { answer, latitude, longitude });
    return NextResponse.json({ success: true, ...result });
  } catch (e) {
    if (isRollCallError(e)) return NextResponse.json({ success: false, error: e.message, code: e.code }, { status: e.status });
    console.error("[roll-call] answer:", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not save your answer." }, { status: 500 });
  }
}

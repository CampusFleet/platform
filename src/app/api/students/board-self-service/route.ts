import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { checkInResponseBody, codeCheckIn, studentFromSession } from "@/lib/boarding/self-check-in";
export const dynamic = "force-dynamic";
const Body = z
  .object({
    code: z.string().trim().min(1).max(512).optional(),
    latitude: z.number().min(-90).max(90).nullish(),
    longitude: z.number().min(-180).max(180).nullish(),
    // Door display scans (docs/STUDENT_TRUST.md): fix accuracy and the Android mock-location flag.
    accuracyM: z.number().min(0).max(100_000).nullish(),
    mocked: z.boolean().nullish(),
    // Legacy app builds: { busId, rollingPayload | rollingToken }. The code carries the bus; busId is ignored.
    busId: z.union([z.string(), z.number()]).optional(),
    rollingPayload: z.string().trim().min(1).max(512).optional(),
    rollingToken: z.string().trim().min(1).max(512).optional(),
  })
  .transform((b) => ({ code: b.code ?? b.rollingPayload ?? b.rollingToken ?? "", latitude: b.latitude, longitude: b.longitude, accuracyM: b.accuracyM, mocked: b.mocked }))
  .refine((b) => b.code.length > 0);
/**
 * POST /api/students/board-self-service (student). Check-in with a scanned rolling code: the conductor's live QR,
 * the transport manager's campus QR or the ESP32 door display (docs/BOARDING_LAYERS.md). Always the student's own
 * booking for the shift now; no walk-on bookings, no seat claiming.
 * → { success, busNumber, seatNumber, shiftName, alreadyBoarded, method } or { success: false, code, message }.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const who = await studentFromSession(session);
  if (!who.ok) return NextResponse.json(who.body, { status: who.status });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const { body, status } = checkInResponseBody(await codeCheckIn(who.student, session!.userId, parsed.data));
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

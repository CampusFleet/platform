import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { checkInResponseBody, gpsCheckIn, studentFromSession } from "@/lib/boarding/self-check-in";
export const dynamic = "force-dynamic";
const Body = z.object({
  latitude: z.number().min(-90).max(90).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
  accuracyM: z.number().min(0).max(100_000).nullish(),
  mocked: z.boolean().nullish(),
  source: z.enum(["app", "web"]),
});
/**
 * POST /api/students/gps-check-in (student). Marks the student on their own bus for the shift now when the phone
 * is within the campus's GPS check-in distance of the bus's live position (docs/BOARDING_LAYERS.md, layer 1).
 * One try per 10 s (WAIT). Errors: { success: false, code, message, distanceM? }.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const who = await studentFromSession(session);
  if (!who.ok) return NextResponse.json(who.body, { status: who.status });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const { body, status } = checkInResponseBody(await gpsCheckIn(who.student, session!.userId, parsed.data));
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

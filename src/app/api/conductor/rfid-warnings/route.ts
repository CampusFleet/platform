import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { answerRfidWarning, listRfidWarnings, rfidWarningAccess } from "@/lib/trust/conductor-warnings";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store, max-age=0, must-revalidate" };
const Query = z.object({ busId: z.string().regex(/^\d{1,12}$/) });
const Body = z.object({ flagId: z.string().uuid(), result: z.enum(["match", "mismatch"]) });

/**
 * GET /api/conductor/rfid-warnings?busId= — today's open "card already used on this trip" warnings of a bus
 * (docs/STUDENT_TRUST.md). Crew of that bus today, or a transport manager of its campus. Never a score.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const q = Query.safeParse({ busId: req.nextUrl.searchParams.get("busId") ?? "" });
  if (!q.success) return NextResponse.json({ success: false, error: "Missing or invalid busId parameter." }, { status: 400 });
  const access = await rfidWarningAccess(session, Number(q.data.busId));
  if (!access.ok) return NextResponse.json({ success: false, error: access.message }, { status: access.status });
  try {
    return NextResponse.json({ warnings: await listRfidWarnings(access.value.busId) }, { headers: NO_STORE });
  } catch (e) {
    console.error("[rfid-warnings] list:", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not load card warnings." }, { status: 500 });
  }
}

/** POST /api/conductor/rfid-warnings { flagId, result: match | mismatch } → { ok: true } */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  try {
    const r = await answerRfidWarning(session, body.data.flagId, body.data.result);
    if (!r.ok) return NextResponse.json({ success: false, error: r.message }, { status: r.status });
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[rfid-warnings] answer:", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not save the answer." }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { mintCode } from "@/lib/boarding/rolling-codes";
import { crewCodeAccess } from "@/lib/boarding/code-access";
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store, max-age=0, must-revalidate" };
const Query = z.object({ busId: z.string().regex(/^\d{1,12}$/) });
/**
 * GET /api/boarding/rolling-token?busId= — the conductor's live check-in QR (conductor kind, 2 s step).
 * Allowed: the conductor or driver crewing that bus today, or a transport manager for a bus of their campus.
 * Not gated by any boarding-method setting (docs/BOARDING_LAYERS.md layer 3). The ESP32 door display mints its
 * own codes on the device.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const q = Query.safeParse({ busId: new URL(req.url).searchParams.get("busId") ?? "" });
  if (!q.success) return NextResponse.json({ success: false, error: "Missing or invalid busId parameter." }, { status: 400 });
  const access = await crewCodeAccess(session, Number(q.data.busId));
  if (!access.ok) return NextResponse.json({ success: false, error: access.message, message: access.message }, { status: access.status });
  let code;
  try {
    code = mintCode("crew", access.value.busId);
  } catch (err) {
    console.error("[rolling-token]", (err as Error).message);
    return NextResponse.json({ success: false, error: "Check-in QR is not configured on the server." }, { status: 503 });
  }
  const nowSec = Math.floor(Date.now() / 1000);
  return NextResponse.json(
    {
      success: true,
      payload: {
        busId: String(access.value.busId),
        busNumber: access.value.busNumber,
        qrPayloadString: code.qrPayloadString,
        token: code.token,
        timeBlock: code.timeBlock,
        timestampSec: nowSec,
        stepSeconds: code.stepSeconds,
        remainingInStepSec: code.remainingInStepSec,
      },
      serverTimeSec: nowSec,
      stepSeconds: code.stepSeconds,
      remainingInStepSec: code.remainingInStepSec,
    },
    { headers: NO_STORE }
  );
}

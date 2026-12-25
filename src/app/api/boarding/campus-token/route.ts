import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { mintCode } from "@/lib/boarding/rolling-codes";
import { campusCodeAccess } from "@/lib/boarding/code-access";
export const dynamic = "force-dynamic";
/**
 * GET /api/boarding/campus-token (transport manager) — the campus check-in QR of the manager's own campus
 * (campus kind, 2 s step). Any student of that campus scans it to mark their own bus (docs/BOARDING_LAYERS.md layer 4).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const access = await campusCodeAccess(session);
  if (!access.ok) return NextResponse.json({ success: false, error: access.message, message: access.message }, { status: access.status });
  let code;
  try {
    code = mintCode("campus", access.value.id);
  } catch (err) {
    console.error("[campus-token]", (err as Error).message);
    return NextResponse.json({ success: false, error: "Check-in QR is not configured on the server." }, { status: 503 });
  }
  const nowSec = Math.floor(Date.now() / 1000);
  return NextResponse.json(
    {
      success: true,
      payload: {
        campusId: access.value.id,
        campusName: access.value.name,
        qrPayloadString: code.qrPayloadString,
        token: code.token,
        timeBlock: code.timeBlock,
        timestampSec: nowSec,
        stepSeconds: code.stepSeconds,
        remainingInStepSec: code.remainingInStepSec,
      },
      campusId: access.value.id,
      campusName: access.value.name,
      serverTimeSec: nowSec,
      stepSeconds: code.stepSeconds,
      remainingInStepSec: code.remainingInStepSec,
    },
    { headers: { "Cache-Control": "no-store, max-age=0, must-revalidate" } }
  );
}

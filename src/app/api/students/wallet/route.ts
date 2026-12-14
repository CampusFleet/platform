import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { resolveActingStudentId } from "@/lib/security/actor";
import { getWallet } from "@/lib/fares/wallet";
import { pendingRideFor, toPublicPending } from "@/lib/fares/pending-ride";

export const dynamic = "force-dynamic";

/**
 * GET /api/students/wallet → the signed-in student's wallet (fares plan F3): wallet balance, money kept for
 * assigned rides, unpaid rides, history, and the next ride waiting for payment (shift and time only).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const { studentId } = await resolveActingStudentId(session, null);
  if (!studentId) return NextResponse.json({ success: false, error: "Finish your details first." }, { status: 404 });
  try {
    const [wallet, pending] = await Promise.all([getWallet(studentId), pendingRideFor(studentId)]);
    const { balancePaise: _b, heldPaise: _h, ...pub } = wallet;
    return NextResponse.json({ success: true, wallet: pub, pendingRide: toPublicPending(pending) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[wallet]", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not load your wallet." }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { resolveActingStudentId } from "@/lib/security/actor";
import { getWallet } from "@/lib/fares/wallet";
import { pendingRideFor, toPublicPending } from "@/lib/fares/pending-ride";
import { studentRefunds } from "@/lib/fares/refunds";
import { getPlanOptions } from "@/lib/fares/student-plan";
import { getPassQuote } from "@/lib/fares/pass-from-wallet";

export const dynamic = "force-dynamic";

/**
 * GET /api/students/wallet → the signed-in student's wallet (fares plan F3): wallet balance, money kept for
 * assigned rides, unpaid rides, history, the next ride waiting for payment (shift and time only) and
 * refund requests (F7), and what the semester pass would cost from the wallet (pass: null when not offered).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const { studentId } = await resolveActingStudentId(session, null);
  if (!studentId) return NextResponse.json({ success: false, error: "Finish your details first." }, { status: 404 });
  try {
    const [wallet, pending, refunds, plan] = await Promise.all([getWallet(studentId), pendingRideFor(studentId), studentRefunds(studentId), getPlanOptions(session.userId)]);
    const { balancePaise: _b, heldPaise: _h, ...pub } = wallet;
    const quote = plan.studentId === studentId && plan.passEnabled && !plan.passActive ? await getPassQuote(studentId) : null;
    const pass = quote && quote.feeDuePaise > 0 ? { feeDuePaise: quote.feeDuePaise, fromWalletPaise: quote.fromWalletPaise, payNowPaise: quote.payNowPaise } : null;
    return NextResponse.json({ success: true, wallet: pub, pendingRide: toPublicPending(pending), refunds, pass }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[wallet]", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not load your wallet." }, { status: 500 });
  }
}

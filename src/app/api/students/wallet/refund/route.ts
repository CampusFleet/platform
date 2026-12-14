import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { resolveActingStudentId } from "@/lib/security/actor";
import { requestRefund } from "@/lib/fares/refunds";

export const dynamic = "force-dynamic";

/**
 * POST /api/students/wallet/refund { amountRupees, reason? } → ask for wallet money back (fares plan F7).
 * The amount is kept aside until a transport admin decides; approved money goes back to the Razorpay payments.
 */
const Body = z.object({
  amountRupees: z.number().int().min(1).max(100000),
  reason: z.string().trim().max(300).optional(),
});

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ success: false, error: "Enter a whole amount in rupees." }, { status: 400 });
  const { studentId } = await resolveActingStudentId(session, null);
  if (!studentId) return NextResponse.json({ success: false, error: "Finish your details first." }, { status: 404 });
  const r = await requestRefund(studentId, body.data.amountRupees * 100, body.data.reason ?? null);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true });
}

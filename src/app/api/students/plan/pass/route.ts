import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { getPlanOptions } from "@/lib/fares/student-plan";
import { buyPassFromWallet, getPassQuote } from "@/lib/fares/pass-from-wallet";
import { faceIdRequiredButMissing } from "@/lib/face/status";
export const dynamic = "force-dynamic";
/**
 * GET  /api/students/plan/pass → how the signed-in student's semester pass can be paid from their wallet
 *      ({ quote: null } when the wallet is not used or the fee is not set).
 * POST /api/students/plan/pass { mode: "WALLET" } → buy the pass with wallet money only (src/lib/fares/pass-from-wallet.ts).
 *      For wallet + Razorpay, the client creates a PASS_TOPUP link (create-link).
 * Students only (ROLE_RULES /api/students/plan); always the caller's own record.
 */
async function load(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return { error: NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 }) };
  const plan = await getPlanOptions(session.userId);
  if (!plan.studentId) return { error: NextResponse.json({ success: false, error: "Finish your details first." }, { status: 404 }) };
  return { session, plan, studentId: plan.studentId };
}

export async function GET(req: NextRequest) {
  const r = await load(req);
  if ("error" in r) return r.error;
  if (!r.plan.ready || !r.plan.passEnabled || r.plan.passActive) return NextResponse.json({ success: true, quote: null });
  const quote = await getPassQuote(r.studentId);
  return NextResponse.json({ success: true, quote }, { headers: { "cache-control": "no-store" } });
}

const Body = z.object({ mode: z.literal("WALLET") });
export async function POST(req: NextRequest) {
  const r = await load(req);
  if ("error" in r) return r.error;
  if (!Body.safeParse(await req.json().catch(() => null)).success) {
    return NextResponse.json({ success: false, error: "Choose how to pay." }, { status: 400 });
  }
  if (!r.plan.passEnabled) return NextResponse.json({ success: false, error: "The semester pass is not offered on your campus." }, { status: 409 });
  if (r.plan.passActive) return NextResponse.json({ success: false, code: "ALREADY", error: "Your semester pass is already active." }, { status: 409 });
  if (!r.plan.profileDone) return NextResponse.json({ success: false, error: "Finish your details, pickup stop and photo first." }, { status: 409 });
  if (r.session.role === "student" && (await faceIdRequiredButMissing(r.studentId))) {
    return NextResponse.json({ success: false, code: "FACE_ID_REQUIRED", error: "Set up Face ID first. The bus door cameras use it to check you in." }, { status: 409 });
  }
  const bought = await buyPassFromWallet(r.studentId, "student-wallet");
  if (!bought.ok) {
    const status = bought.code === "NOT_READY" ? 503 : bought.code === "FAILED" ? 500 : 409;
    return NextResponse.json({ success: false, code: bought.code, error: bought.error, shortPaise: bought.shortPaise ?? null }, { status });
  }
  return NextResponse.json({ success: true, amountPaise: bought.amountPaise, ridesCovered: bought.ridesCovered, returnedPaise: bought.returnedPaise });
}

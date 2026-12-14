import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { approveRefund, refundQueue, rejectRefund } from "@/lib/fares/refunds";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Wallet refund requests (fares plan F7), transport admin, students on own campuses only (campus scope in
 * lib/fares/refunds.ts via studentIdsInScope).
 * GET → queue. POST { action: "APPROVE", id } → Razorpay refunds, newest payment first.
 * POST { action: "REJECT", id, note } → money back to the wallet. Both are audited in the rpc.
 */
const onlyTransportAdmin = (role: string) => role === "transport_admin";
const Id = z.string().uuid();
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("APPROVE"), id: Id }),
  z.object({ action: z.literal("REJECT"), id: Id, note: z.string().trim().min(3, "Give a reason.").max(300) }),
]);

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !onlyTransportAdmin(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  return NextResponse.json({ success: true, ...(await refundQueue(session)) }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !onlyTransportAdmin(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ success: false, error: body.error.issues[0]?.message || "Invalid request." }, { status: 400 });
  if (body.data.action === "REJECT") {
    const r = await rejectRefund(session, body.data.id, body.data.note);
    if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
    return NextResponse.json({ success: true });
  }
  const r = await approveRefund(session, body.data.id);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  await writeAudit(actorFromSession(session), { action: "WALLET_REFUND_APPROVED", entity: "WalletRefund", entityId: body.data.id, newValue: { refundedPaise: r.refundedPaise, complete: r.complete } }).catch(() => {});
  return NextResponse.json({ success: true, refundedPaise: r.refundedPaise, complete: r.complete, error: r.complete ? undefined : r.error });
}

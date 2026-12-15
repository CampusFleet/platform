import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { resolveActingStudentId } from "@/lib/security/actor";
import { redis } from "@/lib/redis";
import { syncStudentPayments } from "@/lib/payments/razorpay";

export const dynamic = "force-dynamic";

/**
 * POST /api/students/payments/sync → asks Razorpay about the signed-in student's own unfinished payment
 * links and counts what was paid (pass, wallet top-up, ride payment, wallet + payment for the pass). Called silently when the student opens
 * Plan, Wallet or Commute, so a payment made before closing the tab is never lost. At most once per 30 s.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const { studentId } = await resolveActingStudentId(session, null);
  if (!studentId) return NextResponse.json({ success: true, results: [] });
  if (redis) {
    const first = await redis.set(`payments:sync:${studentId}`, 1, { nx: true, ex: 30 }).catch(() => "OK");
    if (first !== "OK") return NextResponse.json({ success: true, results: [], skipped: true });
  }
  try {
    const results = (await syncStudentPayments(studentId)).filter((r) => r.fresh);
    return NextResponse.json({
      success: true,
      results: results.map((r) => ({ purpose: r.purpose, amountPaise: r.amountPaise, activated: r.activated ?? false, ride: r.ride ?? null, passError: r.passError ?? null })),
    });
  } catch (e) {
    console.error("[payments/sync]", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not check your payments." }, { status: 502 });
  }
}

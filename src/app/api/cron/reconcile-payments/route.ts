import { NextRequest, NextResponse } from "next/server";
import Razorpay from "razorpay";
import { isAuthorizedCron } from "@/lib/security/cron-auth";
import { isSafeId } from "@/lib/security/safe-id";
import { writeAudit, SYSTEM_ACTOR } from "@/lib/audit/log";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { confirmPayment, razorpayKeys } from "@/lib/payments/razorpay";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const WINDOW_HOURS = 48;
const PAGE = 100;
const MAX_PAGES = 20;

/**
 * GET /api/cron/reconcile-payments: backup for payments nobody confirmed (the student closed the tab after
 * paying). Called every 10 minutes by pg_cron through pg_net (migration 20261222; Vercel Hobby crons run only
 * daily). Reads every captured Razorpay payment of the last 48 hours and counts each CampusFleet one once:
 * pass, wallet top-up or ride payment (src/lib/payments/razorpay.ts confirmPayment). There is no webhook.
 */
export async function GET(request: NextRequest) {
  // Header only: secrets in query strings end up in access logs.
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  const keys = razorpayKeys();
  if (!keys) {
    return NextResponse.json({ success: false, error: "Razorpay credentials not configured" }, { status: 500 });
  }

  try {
    const razorpay = new Razorpay({ key_id: keys.keyId, key_secret: keys.keySecret });
    const to = Math.floor(Date.now() / 1000);
    const from = to - WINDOW_HOURS * 3600;

    const captured: any[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const res: any = await razorpay.payments.all({ from, to, count: PAGE, skip: page * PAGE });
      const items = (res?.items || []) as any[];
      captured.push(...items.filter((p) => p.status === "captured"));
      if (items.length < PAGE) break;
    }

    const reconciled: string[] = [];
    let failed = 0;
    for (const payment of captured) {
      const studentId = payment.notes?.studentId;
      if (!isSafeId(studentId) || !isSafeId(payment.id)) continue; // not a CampusFleet payment
      const { data: exists } = await supabaseAdmin.from("students").select("id").eq("id", studentId).maybeSingle();
      if (!exists) continue;
      try {
        const r = await confirmPayment({ studentId, paymentId: payment.id, amountPaise: Number(payment.amount) || 0, notes: payment.notes, source: "reconcile-payments" });
        if (r.fresh) {
          reconciled.push(payment.id);
          await writeAudit(SYSTEM_ACTOR, {
            action: "RAZORPAY_CRON_RECONCILED",
            entity: "Student",
            entityId: studentId,
            newValue: { paymentId: payment.id, purpose: r.purpose, amountPaise: r.amountPaise, activated: r.activated ?? null },
          }).catch(() => {});
        }
      } catch (e) {
        failed++;
        console.error("[reconcile-payments]", payment.id, (e as Error).message);
      }
    }

    return NextResponse.json({ success: true, scanned: captured.length, reconciledCount: reconciled.length, reconciledIds: reconciled, failed });
  } catch (err: any) {
    console.error("Razorpay cron reconcile error:", err?.message || err);
    return NextResponse.json({ success: false, error: "Reconcile failed." }, { status: 500 });
  }
}

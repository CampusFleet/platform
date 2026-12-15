import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getSessionFromRequest } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { isManageRole } from "@/lib/security/actor";
import { isSafeId } from "@/lib/security/safe-id";
import { confirmLink, fetchPaymentLink, purposeOf, razorpayKeys } from "@/lib/payments/razorpay";

/**
 * POST /api/payments/razorpay/verify-link: the student is back from a Razorpay payment link.
 * The callback signature is checked, then Razorpay itself is asked for the link (server to server); only a
 * captured payment counts. Pass → recorded and the pass activated; wallet top-up / ride payment → credited
 * once (credit_wallet). Shared with the sync and the reconcile cron: src/lib/payments/razorpay.ts.
 */
export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }

  try {
    const body = await request.json();
    const {
      razorpay_payment_id,
      razorpay_payment_link_id,
      razorpay_payment_link_reference_id,
      razorpay_payment_link_status,
      razorpay_signature,
    } = body || {};

    if (!razorpay_payment_id || !razorpay_payment_link_id || !razorpay_signature || !razorpay_payment_link_reference_id || !razorpay_payment_link_status) {
      return NextResponse.json({ success: false, error: "Missing required payment parameters." }, { status: 400 });
    }
    if (!isSafeId(razorpay_payment_link_id) || !isSafeId(razorpay_payment_id)) {
      return NextResponse.json({ success: false, error: "Invalid payment parameters." }, { status: 400 });
    }

    const keys = razorpayKeys();
    if (!keys) {
      return NextResponse.json({ success: false, error: "Razorpay credentials not configured on the server." }, { status: 500 });
    }

    // HMAC-SHA256(payment_link_id|payment_link_reference_id|payment_link_status|payment_id, secret)
    const expected = crypto
      .createHmac("sha256", keys.keySecret)
      .update(`${razorpay_payment_link_id}|${razorpay_payment_link_reference_id}|${razorpay_payment_link_status}|${razorpay_payment_id}`)
      .digest("hex");
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(String(razorpay_signature), "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return NextResponse.json({ success: false, error: "Invalid payment signature. Verification failed." }, { status: 400 });
    }

    const link = await fetchPaymentLink(razorpay_payment_link_id);
    if (!link) {
      return NextResponse.json({ success: false, error: "Could not reach Razorpay. Your payment will be checked again automatically." }, { status: 502 });
    }
    const studentId = link.notes?.studentId;
    if (!isSafeId(studentId)) {
      return NextResponse.json({ success: false, error: "Could not tell whose payment this is." }, { status: 400 });
    }

    // Only the payer (or staff) may confirm it.
    if (!isManageRole(session.role || "")) {
      const { data: owner } = await supabaseAdmin.from("students").select("user_id").eq("id", studentId).maybeSingle();
      if (!owner || owner.user_id !== session.userId) {
        return NextResponse.json({ success: false, error: "This payment belongs to another account." }, { status: 403 });
      }
    }

    const purpose = purposeOf(link.notes);
    const results = await confirmLink(link, studentId, "verify-link");
    if (results.length === 0) {
      return NextResponse.json({ success: false, purpose, error: "Razorpay has not confirmed this payment yet. It will be checked again automatically." }, { status: 409 });
    }
    if (results.some((r) => r.notReady)) {
      return NextResponse.json({ success: false, purpose, error: "The wallet is not set up yet. The transport office has been told." }, { status: 503 });
    }
    const amountPaise = results.reduce((s, r) => s + r.amountPaise, 0);
    return NextResponse.json({
      success: true,
      purpose,
      amountPaise,
      activated: results.some((r) => r.activated),
      ride: results.find((r) => r.ride)?.ride ?? null,
      passError: results.find((r) => r.passError)?.passError ?? null,
      studentId,
      userId: session.userId,
    });
  } catch (error: any) {
    console.error("Razorpay Link Verification Error:", error?.message || error);
    return NextResponse.json({ success: false, error: "Server error verifying payment link." }, { status: 500 });
  }
}

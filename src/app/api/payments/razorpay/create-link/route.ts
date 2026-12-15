import { NextRequest, NextResponse } from "next/server";
import { getSemesterFee } from "@/lib/students/fees";
import { getSessionFromRequest } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { faceIdRequiredButMissing } from "@/lib/face/status";
import { isManageRole, resolveActingStudentId } from "@/lib/security/actor";
import { getPlanOptions } from "@/lib/fares/student-plan";
import { WALLET_TOPUP, RIDE_PAYMENT, PASS_TOPUP, MIN_TOPUP_RUPEES, MAX_TOPUP_RUPEES } from "@/lib/fares/wallet-shared";
import { getPassQuote } from "@/lib/fares/pass-from-wallet";
import { pendingRideFor } from "@/lib/fares/pending-ride";
import { recordPaymentLink, type LinkPurpose } from "@/lib/payments/razorpay";

/**
 * POST /api/payments/razorpay/create-link: a Razorpay payment link for
 * - the semester pass (default): the server-priced outstanding fee;
 * - purpose WALLET_TOPUP: the student's own wallet, amountRupees ₹50–₹5000;
 * - purpose RIDE_PAYMENT: exactly what the student's next payment-pending ride still needs (server computed),
 *   refused after the booking cutoff; the link expires at the cutoff;
 * - purpose PASS_TOPUP: the part of the semester pass the wallet cannot cover (server computed, getPassQuote);
 *   when paid, the money goes to the wallet and the pass is bought from it (confirmPayment).
 * Payment links only (no webhook): see src/lib/payments/razorpay.ts.
 */
export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) || {};
    // Students act on their own record only (session); staff may name a student.
    const { studentId } = await resolveActingStudentId(session, typeof body.studentId === "string" ? body.studentId : null);
    if (!studentId) {
      return NextResponse.json({ success: false, error: "Student record not found. Please complete your profile first." }, { status: 404 });
    }

    // Fetch student details including zone_code and campus_id for server-side price verification
    const { data: studentRecord } = await supabaseAdmin
      .from("students_full")
      .select("user_id, phone, full_name, email, zone_code, campus_id, total_fee_due, total_fee_paid")
      .eq("id", studentId)
      .maybeSingle();

    if (!studentRecord) {
      return NextResponse.json({ success: false, error: "Student record not found. Please complete your profile first." }, { status: 404 });
    }

    // Wallet payments (fares F3 / F5): the student's own wallet only.
    const isTopup = body.purpose === WALLET_TOPUP;
    const isRide = body.purpose === RIDE_PAYMENT;
    const isPassTopup = body.purpose === PASS_TOPUP;
    const purpose: LinkPurpose = isTopup ? WALLET_TOPUP : isRide ? RIDE_PAYMENT : isPassTopup ? PASS_TOPUP : "PASS";
    let amountInPaise: number;
    let rideReservationId: string | null = null;
    let expireBy: number | null = null;
    if ((isTopup || isRide || isPassTopup) && studentRecord.user_id !== session.userId) {
      return NextResponse.json({ success: false, error: "You can only add money to your own wallet." }, { status: 403 });
    }
    if (isRide) {
      const plan = await getPlanOptions(session.userId);
      if (!plan.ready || !plan.perTripEnabled) {
        return NextResponse.json({ success: false, error: "Pay per trip is not offered on your campus." }, { status: 409 });
      }
      const pending = await pendingRideFor(studentId);
      if (!pending) {
        return NextResponse.json({ success: false, code: "NO_PENDING_RIDE", error: "You have no ride waiting for payment. Booking may have closed." }, { status: 409 });
      }
      const cutoffMs = new Date(pending.cutoffAt).getTime();
      if (cutoffMs <= Date.now()) {
        return NextResponse.json({ success: false, code: "CUTOFF", error: "Booking for this ride has closed." }, { status: 409 });
      }
      // Razorpay needs expire_by at least 15 minutes ahead; closer than that the link has no expiry.
      if (cutoffMs - Date.now() >= 16 * 60_000) expireBy = Math.floor(cutoffMs / 1000);
      amountInPaise = pending.shortPaise;
      rideReservationId = pending.reservationId;
    } else if (isPassTopup) {
      const plan = await getPlanOptions(session.userId);
      if (!plan.passEnabled) {
        return NextResponse.json({ success: false, error: "The semester pass is not offered on your campus." }, { status: 409 });
      }
      if (plan.passActive) {
        return NextResponse.json({ success: false, code: "ALREADY", error: "Your semester pass is already active." }, { status: 409 });
      }
      const quote = await getPassQuote(studentId);
      if (!quote) {
        return NextResponse.json({ success: false, error: "Your semester fee is not set yet, or the wallet is not ready. Contact the transport office." }, { status: 409 });
      }
      if (quote.feeDuePaise <= 0) {
        return NextResponse.json({ success: false, error: "No outstanding balance. Your fees are fully paid." }, { status: 400 });
      }
      if (quote.payNowPaise <= 0) {
        return NextResponse.json({ success: false, code: "WALLET_COVERS", error: "Your wallet already covers the pass. Pay from the wallet instead." }, { status: 409 });
      }
      amountInPaise = quote.payNowPaise;
    } else if (isTopup) {
      const rupees = Number(body.amountRupees);
      if (!Number.isInteger(rupees) || rupees < MIN_TOPUP_RUPEES || rupees > MAX_TOPUP_RUPEES) {
        return NextResponse.json({ success: false, error: `Enter a whole amount from ₹${MIN_TOPUP_RUPEES} to ₹${MAX_TOPUP_RUPEES}.` }, { status: 400 });
      }
      const plan = await getPlanOptions(session.userId);
      if (!plan.ready || !plan.perTripEnabled) {
        return NextResponse.json({ success: false, error: "The wallet is not offered on your campus." }, { status: 409 });
      }
      amountInPaise = rupees * 100;
    } else {
      // The semester pass may be switched off by the transport admin (fare_settings).
      if (studentRecord.user_id) {
        const plan = await getPlanOptions(studentRecord.user_id);
        if (!plan.passEnabled) {
          return NextResponse.json({ success: false, error: "The semester pass is not offered on your campus." }, { status: 409 });
        }
      }
      // Server-authoritative price (same helper as the payments page)
      const serverFee = (await getSemesterFee(studentRecord)) ?? 0;
      if (serverFee <= 0) {
        return NextResponse.json({ success: false, error: "Your semester fee is not set yet. Contact the transport office." }, { status: 400 });
      }
      const alreadyPaid = Number(studentRecord.total_fee_paid) || 0;
      const amountToPay = Math.max(0, serverFee - alreadyPaid);
      if (amountToPay <= 0) {
        return NextResponse.json({ success: false, error: "No outstanding balance. Your fees are fully paid." }, { status: 400 });
      }
      amountInPaise = Math.round(amountToPay * 100);
    }

    // Verify ownership
    const isStaffOrAdmin = isManageRole(session.role || "");
    if (!isStaffOrAdmin) {
      if (!studentRecord || studentRecord.user_id !== session.userId) {
        return NextResponse.json(
          { success: false, error: "You can only generate orders for your own account." },
          { status: 403 }
        );
      }
    }

    // Camera boarding is on: the student must set up Face ID before the pass is activated.
    if ((purpose === "PASS" || purpose === PASS_TOPUP) && session.role === "student" && (await faceIdRequiredButMissing(studentId))) {
      return NextResponse.json(
        { success: false, code: "FACE_ID_REQUIRED", error: "Set up Face ID first. The bus door cameras use it to check you in." },
        { status: 409 }
      );
    }
    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
      return NextResponse.json(
        { success: false, error: "Razorpay credentials not configured on the server." },
        { status: 500 }
      );
    }

    const keyId = process.env.RAZORPAY_KEY_ID.trim().replace(/['"]/g, "").replace(/\\n/g, "").replace(/\\r/g, "");
    const keySecret = process.env.RAZORPAY_KEY_SECRET.trim().replace(/['"]/g, "").replace(/\\n/g, "").replace(/\\r/g, "");

    const host = request.headers.get("host") || "campusfleet.vercel.app";
    const protocol = host.includes("localhost") ? "http" : "https";
    // Only our own portal pages may receive the payment return (no open redirect).
    const requested = typeof body.callbackPath === "string" ? body.callbackPath : "";
    const callbackPath = /^\/portal(\/[a-z0-9/_-]*)?$/i.test(requested) ? requested : isTopup ? "/portal/wallet" : isRide ? "/portal" : "/portal/plan";
    const callbackUrl = `${protocol}://${host}${callbackPath}`;

    const options = {
      amount: amountInPaise,
      currency: "INR",
      accept_partial: false,
      reference_id: `ref_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 8)}`,
      description: isTopup ? "CampusFleet wallet top-up" : isRide ? "CampusFleet ride fare" : isPassTopup ? "CampusFleet Transit Pass (rest after wallet)" : "CampusFleet Transit Pass",
      ...(expireBy ? { expire_by: expireBy } : {}),
      customer: {
        name: studentRecord?.full_name || session.fullName || "Student",
        ...(studentRecord?.email || session.email ? { email: studentRecord?.email || session.email } : {}),
        ...(studentRecord?.phone ? { contact: studentRecord.phone } : {})
      },
      notify: {
        sms: !!studentRecord?.phone,
        email: Boolean(studentRecord?.email || session.email)
      },
      reminder_enable: false,
      notes: {
        studentId: studentId,
        userId: session.userId,
        ...(purpose !== "PASS" ? { purpose } : {}),
        ...(rideReservationId ? { reservationId: rideReservationId } : {}),
      },
      callback_url: callbackUrl,
      callback_method: "get"
    };

    const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const rzpRes = await fetch("https://api.razorpay.com/v1/payment_links", {
      method: "POST",
      headers: {
        "Authorization": `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(options),
    });

    const linkData = await rzpRes.json();

    if (!rzpRes.ok) {
      console.error("Razorpay API Error:", linkData);
      let errMsg = linkData.error?.description || linkData.error?.message || "Failed to create payment link";
      if (errMsg.includes("Authentication failed") || rzpRes.status === 401) {
        errMsg = `Razorpay Authentication Failed: Your keys (${keyId.substring(0, 5)}...) are invalid.`;
      }
      return NextResponse.json({ success: false, error: errMsg }, { status: 400 });
    }

    await recordPaymentLink({ linkId: linkData.id, studentId, purpose, amountPaise: amountInPaise, reservationId: rideReservationId });

    return NextResponse.json({
      success: true,
      amountPaise: amountInPaise,
      short_url: linkData.short_url,
      link_id: linkData.id
    });
  } catch (err: any) {
    console.error("Razorpay create-link error:", err);
    return NextResponse.json({ success: false, error: "Internal server error generating link." }, { status: 500 });
  }
}

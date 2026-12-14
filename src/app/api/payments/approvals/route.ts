import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { getSessionFromRequest } from "@/lib/jwt";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { isManageRole } from "@/lib/security/actor";
import { studentIdsInScope, studentOutsideScope } from "@/lib/security/campus-scope";

/**
 * GET /api/payments/approvals
 * Fetch payment submissions for staff review.
 * Requires staff/admin authentication.
 */
export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  const isStaffOrAdmin =
    session && isManageRole(session.role);

  // Allow students to query their own submissions (filtered below)
  if (!session) {
    return NextResponse.json(
      { success: false, error: "Authentication required." },
      { status: 401 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const studentIdFilter = searchParams.get("studentId");

    let query = supabaseAdmin
      .from("payment_submissions_full")
      .select("*")
      .order("created_at", { ascending: false });

    // Non-staff can only see their OWN submissions: the student ID is resolved from
    // the session, so a different ?studentId= cannot be used to read other students' payments.
    if (!isStaffOrAdmin) {
      const { data: ownStudent } = await supabaseAdmin
        .from("students")
        .select("id")
        .eq("user_id", session.userId)
        .maybeSingle();
      if (!ownStudent?.id || (studentIdFilter && studentIdFilter !== ownStudent.id)) {
        return NextResponse.json(
          { success: false, error: "Insufficient permissions." },
          { status: 403 }
        );
      }
      query = query.eq("student_id", ownStudent.id);
    } else if (studentIdFilter) {
      query = query.eq("student_id", studentIdFilter);
    }

    if (status && status !== "ALL") {
      query = query.eq("status", status);
    }

    const { data: submissions, error } = await query;
    if (error) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500 }
      );
    }

    // Staff see only their campuses' students (src/lib/security/campus-scope.ts).
    const allowed = isStaffOrAdmin ? await studentIdsInScope(session) : null;
    const list = (submissions || []).filter((s: any) => !allowed || allowed.has(s.student_id));
    return NextResponse.json({ success: true, submissions: list });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Internal server error" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/payments/approvals { submissionId, action: "REVERIFY_RAZORPAY" }
 * Staff re-check of a Razorpay payment that did not activate (the Ledger's "Needs attention" list).
 * Manual approve / reject was removed: students pay through Razorpay only (no receipt uploads).
 */
export async function POST(request: NextRequest) {
  // ── Auth Guard — Staff/Admin Only ───────────────────────────────────
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      { success: false, error: "Authentication required." },
      { status: 401 }
    );
  }

  if (!isManageRole(session.role)) {
    return NextResponse.json(
      { success: false, error: "Only transport staff can check payments." },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const { submissionId, action } = body;

    if (!submissionId || !action) {
      return NextResponse.json(
        { success: false, error: "Missing submissionId or action" },
        { status: 400 }
      );
    }

    // Payments are approved by Razorpay (webhook, verify-link, reconcile cron); staff can only re-check one.
    if (action !== "REVERIFY_RAZORPAY") {
      return NextResponse.json(
        { success: false, error: "Payments are approved by Razorpay. Only “Check with Razorpay” is available." },
        { status: 400 }
      );
    }

    // ── Fetch Submission ────────────────────────────────────────────────
    const { data: submission, error: fetchErr } = await supabaseAdmin
      .from("payment_submissions")
      .select("*")
      .eq("id", submissionId)
      .single();
    if (submission?.student_id) {
      const outOfScope = await studentOutsideScope(session, submission.student_id);
      if (outOfScope) return outOfScope;
    }

    if (fetchErr || !submission) {
      return NextResponse.json(
        { success: false, error: "Payment submission not found." },
        { status: 404 }
      );
    }

    const now = new Date().toISOString();
    // The reviewer is the signed-in person; a name sent in the body is not trusted.
    const reviewerName = session.fullName || session.email || "Transport Staff";

    // ── REVERIFY_RAZORPAY ──────────────────────────────────────────────
    if (action === "REVERIFY_RAZORPAY") {
      const txnId = submission.transaction_id;
      if (!txnId || !txnId.startsWith("pay_")) {
        return NextResponse.json({
          success: false,
          error: "Submission does not have a valid Razorpay Payment ID (must start with 'pay_').",
        }, { status: 400 });
      }

      const keyId = (process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "").trim();
      const keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();

      if (keyId && keySecret) {
        try {
          const authHeader = "Basic " + Buffer.from(`${keyId}:${keySecret}`).toString("base64");
          const rzpRes = await fetch(`https://api.razorpay.com/v1/payments/${txnId}`, {
            headers: { Authorization: authHeader },
          });

          if (rzpRes.ok) {
            const rzpData = await rzpRes.json();
            const isCaptured = rzpData.status === "captured";
            const paidAmount = Number(rzpData.amount || 0) / 100;

            if (isCaptured) {
              await supabaseAdmin
                .from("payment_submissions")
                .update({
                  status: "APPROVED",
                  verified_amount: paidAmount,
                  reviewed_by: "Razorpay Live S2S Verification",
                  reviewed_at: now,
                  auto_detected: true,
                })
                .eq("id", submissionId);
              const activated = await activateIfFullyPaid(submission.student_id);
              await writeAudit(actorFromSession(session), {
                action: "PAYMENT_REVERIFIED",
                entity: "PaymentSubmission",
                entityId: submissionId,
                newValue: { studentId: submission.student_id, paymentId: txnId, paidAmount, activated, checkedBy: reviewerName },
              }).catch(() => {});
              return NextResponse.json({
                success: true,
                message: `Razorpay confirmed ₹${paidAmount.toLocaleString("en-IN")}.${activated ? " The student's pass is active." : ""}`,
              });
            } else {
              return NextResponse.json({
                success: false,
                error: `Razorpay says this payment is “${rzpData.status}”, not paid. Nothing was changed.`,
              });
            }
          }
        } catch (rzpErr: any) {
          console.warn("Razorpay API re-verify error:", rzpErr);
        }
      }

      // Without a confirmed capture from Razorpay nothing is approved.
      return NextResponse.json({ success: false, error: "Could not reach Razorpay. Try again in a minute." }, { status: 502 });
    }

    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  } catch (err: any) {
    console.error("Payment approvals API error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Internal server error" },
      { status: 500 }
    );
  }
}

/** After a confirmed payment: activate the semester pass when the approved total covers the fee. */
async function activateIfFullyPaid(studentId: string): Promise<boolean> {
  const [{ data: approved }, { data: student }, { data: active }] = await Promise.all([
    supabaseAdmin.from("payment_submissions").select("amount, verified_amount").eq("student_id", studentId).eq("status", "APPROVED"),
    supabaseAdmin.from("students_full").select("total_fee_due").eq("id", studentId).maybeSingle(),
    supabaseAdmin.from("subscriptions").select("id").eq("student_id", studentId).eq("status", "ACTIVE").limit(1),
  ]);
  const paid = (approved || []).reduce((sum: number, r: any) => sum + Number(r.verified_amount || r.amount || 0), 0);
  const due = Number(student?.total_fee_due || 0);
  if (!(due > 0 && paid >= due)) return false;
  if (!active?.length) {
    const { data: plan } = await supabaseAdmin.from("subscription_plans").select("id").limit(1).maybeSingle();
    await supabaseAdmin.from("subscriptions").insert({
      student_id: studentId,
      plan_id: plan?.id || "plan-standard",
      start_date: new Date().toISOString().split("T")[0],
      end_date: new Date(Date.now() + 180 * 86400000).toISOString().split("T")[0],
      status: "ACTIVE",
    });
  }
  await supabaseAdmin.from("students").update({ transport_access_suspended: false }).eq("id", studentId);
  try {
    const { markStudentSubscriptionActiveInCache } = await import("@/lib/redis");
    await markStudentSubscriptionActiveInCache({ studentId });
  } catch {}
  return true;
}

import { db as typedDb } from "@/lib/supabaseClient";
import { isSafeId } from "@/lib/security/safe-id";
import { getSemesterFee } from "@/lib/students/fees";
import { cacheDel } from "@/lib/redis";
import { creditTopup } from "@/lib/fares/wallet";
import { WALLET_TOPUP, RIDE_PAYMENT, PASS_TOPUP } from "@/lib/fares/wallet-shared";
import { buyPassFromWallet } from "@/lib/fares/pass-from-wallet";
import { reservationFareStatus } from "@/lib/fares/pending-ride";

/**
 * Razorpay payment links, server-only. Payment links only, no webhook (removed Dec 2026). A payment is
 * confirmed by asking Razorpay, from three places that all end in confirmPayment:
 * - verify-link, when the student comes back from Razorpay;
 * - syncStudentPayments, whenever the student opens Plan, Wallet or Commute (their own open links);
 * - /api/cron/reconcile-payments, every 10 minutes from pg_cron (migration 20261222).
 * Each step is safe to repeat: a pass payment is recorded once per payment id (payment_submissions), a
 * wallet payment is credited once (credit_wallet / wallet_topups).
 */
const db = typedDb as any;

export type LinkPurpose = "PASS" | typeof WALLET_TOPUP | typeof RIDE_PAYMENT | typeof PASS_TOPUP;

export function purposeOf(notes: Record<string, unknown> | null | undefined): LinkPurpose {
  const p = notes?.purpose;
  return p === WALLET_TOPUP || p === RIDE_PAYMENT || p === PASS_TOPUP ? p : "PASS";
}

export function razorpayKeys(): { keyId: string; keySecret: string } | null {
  const clean = (v?: string) => (v || "").trim().replace(/['"]/g, "").replace(/\\n/g, "").replace(/\\r/g, "");
  const keyId = clean(process.env.RAZORPAY_KEY_ID);
  const keySecret = clean(process.env.RAZORPAY_KEY_SECRET);
  return keyId && keySecret ? { keyId, keySecret } : null;
}

export function razorpayAuthHeader(): string | null {
  const k = razorpayKeys();
  return k ? "Basic " + Buffer.from(`${k.keyId}:${k.keySecret}`).toString("base64") : null;
}

export async function fetchPaymentLink(linkId: string): Promise<any | null> {
  const auth = razorpayAuthHeader();
  if (!auth || !isSafeId(linkId)) return null;
  const res = await fetch(`https://api.razorpay.com/v1/payment_links/${linkId}`, { headers: { Authorization: auth }, cache: "no-store" });
  return res.ok ? res.json() : null;
}

/** Remember a link the app created (migration 20261222). Ignored before the migration. */
export async function recordPaymentLink(row: { linkId: string; studentId: string; purpose: LinkPurpose; amountPaise: number; reservationId?: string | null }) {
  await db
    .from("payment_links")
    .insert({ link_id: row.linkId, student_id: row.studentId, purpose: row.purpose, amount_paise: row.amountPaise, reservation_id: row.reservationId ?? null })
    .then(() => null, () => null);
}

async function markLinkDone(linkId: string) {
  await db.from("payment_links").update({ status: "DONE", done_at: new Date().toISOString() }).eq("link_id", linkId).then(() => null, () => null);
}

/** Pass payment: record it once (APPROVED) and activate the pass when the approved total covers the fee. */
export async function recordPassPayment(p: { studentId: string; paymentId: string; amountPaise: number; source: string }): Promise<{ duplicate: boolean; activated: boolean }> {
  const { data: student } = await db
    .from("students_full")
    .select("id, user_id, email, full_name, zone_code, campus_id, total_fee_due")
    .eq("id", p.studentId)
    .maybeSingle();
  if (!student) throw new Error("Student record not found.");
  const { data: existing } = await db.from("payment_submissions").select("id").eq("transaction_id", p.paymentId).maybeSingle();
  if (!existing) {
    const receiptNumber = `RZP-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const { error } = await db.from("payment_submissions").insert({
      student_id: p.studentId,
      student_name: student.full_name ?? null,
      zone_code: student.zone_code ?? null,
      amount: p.amountPaise / 100,
      receipt_url: `https://dashboard.razorpay.com/app/payments/${p.paymentId}`,
      transaction_id: p.paymentId,
      auto_detected: true,
      status: "APPROVED",
      receipt_number: receiptNumber,
      ocr_full_text: `RAZORPAY_${p.source.toUpperCase().replace(/[^A-Z]/g, "_")}`,
    });
    if (error) throw new Error(error.message);
  }
  const activated = await activatePassIfPaid(student);
  return { duplicate: Boolean(existing), activated };
}

async function activatePassIfPaid(student: { id: string; user_id: string | null; email: string | null; zone_code: string | null; campus_id: string | null; total_fee_due: number | null }) {
  const [{ data: approved }, { data: active }, fee] = await Promise.all([
    db.from("payment_submissions").select("amount, verified_amount").eq("student_id", student.id).eq("status", "APPROVED"),
    db.from("subscriptions").select("id").eq("student_id", student.id).eq("status", "ACTIVE").limit(1),
    getSemesterFee(student),
  ]);
  const paid = ((approved || []) as any[]).reduce((s, r) => s + Number(r.verified_amount || r.amount || 0), 0);
  if (fee != null && paid + 0.005 < fee) return false;
  if (!active?.length) {
    const { data: plan } = await db.from("subscription_plans").select("id").limit(1).maybeSingle();
    await db.from("subscriptions").insert({
      student_id: student.id,
      plan_id: plan?.id || "plan-standard",
      start_date: new Date().toISOString().split("T")[0],
      end_date: new Date(Date.now() + 180 * 86400000).toISOString().split("T")[0],
      status: "ACTIVE",
    });
  }
  await db.from("students").update({ transport_access_suspended: false }).eq("id", student.id);
  try {
    const { markStudentSubscriptionActiveInCache } = await import("@/lib/redis");
    await markStudentSubscriptionActiveInCache({ studentId: student.id, userId: student.user_id, email: student.email });
  } catch {}
  return true;
}

export interface ConfirmResult {
  purpose: LinkPurpose;
  /** false = already counted before (nothing changed now). */
  fresh: boolean;
  amountPaise: number;
  /** PASS / PASS_TOPUP: the pass is active now. */
  activated?: boolean;
  /** PASS_TOPUP: the pass could not be bought (e.g. dues used the money); the money stays in the wallet. */
  passError?: string;
  /** RIDE_PAYMENT: PAID = the ride's fare is kept aside; RELEASED = booking had closed, money stays in the wallet. */
  ride?: "PAID" | "PENDING" | "RELEASED" | null;
  /** The wallet migration is not applied yet. */
  notReady?: boolean;
}

/** Count one captured Razorpay payment for a student, by the link's purpose. */
export async function confirmPayment(p: {
  studentId: string;
  paymentId: string;
  amountPaise: number;
  notes: Record<string, unknown> | null | undefined;
  source: string;
}): Promise<ConfirmResult> {
  const purpose = purposeOf(p.notes);
  const amountPaise = Math.round(Number(p.amountPaise) || 0);
  if (purpose === "PASS") {
    const r = await recordPassPayment({ studentId: p.studentId, paymentId: p.paymentId, amountPaise, source: p.source });
    return { purpose, fresh: !r.duplicate, amountPaise, activated: r.activated };
  }
  const credited = await creditTopup(p.studentId, p.paymentId, amountPaise, p.source, purpose === RIDE_PAYMENT ? "TRIP" : "TOPUP");
  if (!credited) return { purpose, fresh: false, amountPaise, notReady: true };
  if (!credited.ok) throw new Error("Could not add the money to the wallet.");
  const { data: s } = await db.from("students").select("user_id").eq("id", p.studentId).maybeSingle();
  if (s?.user_id) await cacheDel(`ride:v2:${s.user_id}`).catch(() => false);
  const reservationId = typeof p.notes?.reservationId === "string" && isSafeId(p.notes.reservationId) ? p.notes.reservationId : null;
  const ride = purpose === RIDE_PAYMENT && reservationId ? await reservationFareStatus(reservationId) : undefined;
  if (purpose === PASS_TOPUP) {
    // Wallet + this payment buy the pass. Repeating is safe (ALREADY once bought).
    const bought = await buyPassFromWallet(p.studentId, p.source);
    const activated = bought.ok || bought.code === "ALREADY";
    return { purpose, fresh: !credited.duplicate, amountPaise, activated, ...(activated ? {} : { passError: bought.error }) };
  }
  return { purpose, fresh: !credited.duplicate, amountPaise, ride };
}

/** Confirm every captured payment of one link (verify-link and the sync). */
export async function confirmLink(link: any, studentId: string, source: string): Promise<ConfirmResult[]> {
  const out: ConfirmResult[] = [];
  const payments = ((link?.payments || []) as any[]).filter((x) => x?.status === "captured" && isSafeId(x.payment_id));
  for (const pay of payments) {
    out.push(await confirmPayment({ studentId, paymentId: pay.payment_id, amountPaise: Number(pay.amount) || 0, notes: link.notes, source }));
  }
  if (["paid", "expired", "cancelled"].includes(String(link?.status))) await markLinkDone(String(link.id));
  return out;
}

/**
 * Ask Razorpay about the student's own unfinished links from the last 7 days (at most 10) and count what was
 * paid. Used when the student opens Plan, Wallet or Commute.
 */
export async function syncStudentPayments(studentId: string): Promise<ConfirmResult[]> {
  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  const { data, error } = await db
    .from("payment_links")
    .select("link_id")
    .eq("student_id", studentId)
    .eq("status", "CREATED")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error || !data?.length) return [];
  const results: ConfirmResult[] = [];
  for (const row of data as { link_id: string }[]) {
    const link = await fetchPaymentLink(row.link_id);
    if (!link || String(link.notes?.studentId) !== studentId) continue;
    results.push(...(await confirmLink(link, studentId, "student-sync")));
  }
  return results;
}

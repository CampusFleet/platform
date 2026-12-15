import { db as typedDb } from "@/lib/supabaseClient";
import { getSemesterFee } from "@/lib/students/fees";
import { cacheDel } from "@/lib/redis";
import { notifyUsers } from "@/lib/notifications/notify";
import { formatRupees, passSplit, type PassSplit } from "./wallet-shared";
/**
 * The semester pass bought with wallet money (migration 20261227), server-only.
 * - All from the wallet: POST /api/students/plan/pass.
 * - Wallet + Razorpay for the rest: a PASS_TOPUP payment link; when it is paid, confirmPayment
 *   (src/lib/payments/razorpay.ts) credits the wallet and then calls buyPassFromWallet.
 * The pass starts at once. Fares kept for rides not taken yet go back to the wallet (the pass covers them);
 * rides already taken stay charged and unpaid ones stay due.
 */
const db = typedDb as any;

export interface PassQuote extends PassSplit {
  /** Wallet money usable now (balance − kept aside − unpaid rides). */
  walletBalancePaise: number;
  /** Fares kept for rides not taken yet; they come back when the pass is bought. */
  coveredHeldPaise: number;
  duesPaise: number;
}

/** What the pass still costs in paise, priced on the server (same as create-link). null = fee not set. */
export async function passDuePaise(studentId: string): Promise<{ duePaise: number; userId: string | null; email: string | null } | null> {
  const { data: s } = await db
    .from("students_full")
    .select("user_id, email, zone_code, campus_id, total_fee_due, total_fee_paid")
    .eq("id", studentId)
    .maybeSingle();
  if (!s) return null;
  const fee = await getSemesterFee(s);
  if (fee == null || fee <= 0) return null;
  const paid = Number(s.total_fee_paid) || 0;
  return { duePaise: Math.max(0, Math.round((fee - paid) * 100)), userId: s.user_id ?? null, email: s.email ?? null };
}

/** null = migration 20261227 not applied or no fee set. */
export async function getPassQuote(studentId: string): Promise<PassQuote | null> {
  const [due, q] = await Promise.all([passDuePaise(studentId), db.rpc("pass_wallet_quote", { p_student_id: studentId })]);
  if (!due || q.error || !q.data) return null;
  const freePaise = Number(q.data.freePaise) || 0;
  const coveredHeldPaise = Number(q.data.coveredHeldPaise) || 0;
  const duesPaise = Number(q.data.duesPaise) || 0;
  return {
    ...passSplit({ feeDuePaise: due.duePaise, freePaise, coveredHeldPaise, duesPaise }),
    walletBalancePaise: Math.max(0, freePaise - duesPaise),
    coveredHeldPaise,
    duesPaise,
  };
}

export type BuyPassResult =
  | { ok: true; amountPaise: number; ridesCovered: number; returnedPaise: number }
  | { ok: false; code: "ALREADY" | "INSUFFICIENT_BALANCE" | "NOTHING_DUE" | "NO_FEE" | "NOT_READY" | "FAILED"; error: string; shortPaise?: number };

/** Buy the pass with what the wallet has. Safe to repeat: a second call answers ALREADY. */
export async function buyPassFromWallet(studentId: string, source: string): Promise<BuyPassResult> {
  const due = await passDuePaise(studentId);
  if (!due) return { ok: false, code: "NO_FEE", error: "Your semester fee is not set yet. Contact the transport office." };
  if (due.duePaise <= 0) return { ok: false, code: "NOTHING_DUE", error: "No outstanding balance. Your fees are fully paid." };
  const { data, error } = await db.rpc("buy_pass_from_wallet", { p_student_id: studentId, p_amount_paise: due.duePaise, p_source: source });
  if (error) {
    if (error.code === "PGRST202") return { ok: false, code: "NOT_READY", error: "Buying the pass from the wallet needs the 20261227 database update." };
    console.error("[pass-from-wallet]", error.message);
    return { ok: false, code: "FAILED", error: "Could not buy the pass. Try again." };
  }
  if (!data?.ok) {
    const code = ["ALREADY", "INSUFFICIENT_BALANCE", "NOTHING_DUE"].includes(data?.code) ? data.code : "FAILED";
    return { ok: false, code, error: String(data?.error || "Could not buy the pass."), shortPaise: data?.shortPaise != null ? Number(data.shortPaise) : undefined };
  }
  const ridesCovered = Number(data.ridesCovered) || 0;
  const returnedPaise = Number(data.returnedPaise) || 0;
  try {
    const { markStudentSubscriptionActiveInCache } = await import("@/lib/redis");
    await markStudentSubscriptionActiveInCache({ studentId, userId: due.userId, email: due.email });
  } catch {}
  if (due.userId) {
    await cacheDel(`ride:v2:${due.userId}`).catch(() => false);
    const covered =
      ridesCovered > 0
        ? ` ${ridesCovered === 1 ? "1 ride you booked is" : `${ridesCovered} rides you booked are`} now covered by the pass` +
          (returnedPaise > 0 ? ` and ${formatRupees(returnedPaise)} kept for ${ridesCovered === 1 ? "it" : "them"} is back in your wallet.` : ".")
        : "";
    await notifyUsers([due.userId], {
      title: "Semester pass active",
      message: `You paid ${formatRupees(due.duePaise)} from your wallet. Your pass starts today.${covered} When it ends you go back to pay per trip.`,
      url: "/portal/plan",
      type: "PAYMENT",
    });
  }
  return { ok: true, amountPaise: due.duePaise, ridesCovered, returnedPaise };
}

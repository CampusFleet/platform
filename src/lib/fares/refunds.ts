import { db as typedDb } from "@/lib/supabaseClient";
import { redis, cacheDel } from "@/lib/redis";
import { studentIdsInScope } from "@/lib/security/campus-scope";
import { isSafeId } from "@/lib/security/safe-id";
import { razorpayAuthHeader } from "@/lib/payments/razorpay";
import { formatRupees } from "./wallet-shared";

/**
 * Wallet refunds (fares plan F7), server-only. Platform policy: money goes back to the original Razorpay
 * payments after a transport admin approves. A request keeps the amount aside (REFUND_HOLD) so it cannot be
 * spent meanwhile. Approve: Razorpay refunds the newest payments first, then complete_wallet_refund records
 * what Razorpay accepted (a part Razorpay refused goes back to the wallet). Reject: the money goes back.
 * Every money move is one rpc from migration 20261220.
 */
const db = typedDb as any;

export interface RefundRow {
  id: string;
  amountPaise: number;
  status: "PENDING" | "PAID" | "REJECTED" | "FAILED";
  reason: string | null;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
}

const toRow = (r: any): RefundRow => ({
  id: String(r.id),
  amountPaise: Number(r.amount_paise) || 0,
  status: r.status,
  reason: r.reason ?? null,
  decisionNote: r.decision_note ?? null,
  createdAt: r.created_at,
  decidedAt: r.decided_at ?? null,
});

/** The student's own refund requests (newest first) and how much could be refunded (paid in, not refunded yet). */
export async function studentRefunds(studentId: string): Promise<{ requests: RefundRow[]; refundablePaise: number }> {
  const [req, top] = await Promise.all([
    db.from("wallet_refund_requests").select("id, amount_paise, status, reason, decision_note, created_at, decided_at").eq("student_id", studentId).order("created_at", { ascending: false }).limit(10),
    db.from("wallet_topups").select("amount_paise, refunded_paise").eq("student_id", studentId),
  ]);
  if (req.error || top.error) return { requests: [], refundablePaise: 0 };
  const refundablePaise = ((top.data || []) as any[]).reduce((s, r) => s + Math.max(0, Number(r.amount_paise) - Number(r.refunded_paise)), 0);
  return { requests: (req.data || []).map(toRow), refundablePaise };
}

export async function requestRefund(studentId: string, amountPaise: number, reason: string | null) {
  const { data, error } = await db.rpc("request_wallet_refund", { p_student_id: studentId, p_amount_paise: amountPaise, p_reason: reason ?? "" });
  if (error) return { ok: false as const, status: error.code === "PGRST202" ? 503 : 500, error: error.code === "PGRST202" ? "Refunds need the 20261220 database update." : "Could not send the request." };
  if (!data?.ok) return { ok: false as const, status: 409, error: String(data?.error || "Could not send the request.") };
  return { ok: true as const, id: String(data.id) };
}

export interface QueueRow extends RefundRow {
  studentName: string | null;
  studentCode: string | null;
}

/** Refund requests of students on the caller's campuses: waiting ones first, then the last 30 decided. */
export async function refundQueue(session: { userId: string; role: string }): Promise<{ ready: boolean; rows: QueueRow[] }> {
  const allowed = await studentIdsInScope(session);
  const cols = "id, student_id, amount_paise, status, reason, decision_note, created_at, decided_at";
  const [pending, decided] = await Promise.all([
    db.from("wallet_refund_requests").select(cols).eq("status", "PENDING").order("created_at", { ascending: true }).limit(200),
    db.from("wallet_refund_requests").select(cols).neq("status", "PENDING").order("decided_at", { ascending: false }).limit(100),
  ]);
  if (pending.error || decided.error) return { ready: false, rows: [] };
  const all = [...(pending.data || []), ...(decided.data || [])].filter((r: any) => !allowed || allowed.has(r.student_id));
  const rows = [...all.filter((r: any) => r.status === "PENDING"), ...all.filter((r: any) => r.status !== "PENDING").slice(0, 30)];
  const ids = Array.from(new Set(rows.map((r: any) => String(r.student_id)))).filter(isSafeId);
  const { data: students } = ids.length ? await db.from("students_full").select("id, full_name, student_id_code").in("id", ids) : { data: [] };
  const byId = new Map(((students || []) as any[]).map((s) => [String(s.id), s]));
  return {
    ready: true,
    rows: rows.map((r: any) => ({ ...toRow(r), studentName: byId.get(String(r.student_id))?.full_name ?? null, studentCode: byId.get(String(r.student_id))?.student_id_code ?? null })),
  };
}

async function loadInScope(session: { userId: string; role: string }, id: string) {
  const { data: r } = await db.from("wallet_refund_requests").select("id, student_id, amount_paise, status").eq("id", id).maybeSingle();
  if (!r) return null;
  const allowed = await studentIdsInScope(session);
  if (allowed && !allowed.has(r.student_id)) return null;
  return r as { id: string; student_id: string; amount_paise: number; status: string };
}

async function notifyStudent(studentId: string, title: string, message: string) {
  const { data: s } = await db.from("students").select("user_id").eq("id", studentId).maybeSingle();
  if (!s?.user_id) return;
  await db.from("notifications").insert({ user_id: s.user_id, title, message, type: "WALLET_REFUND", is_read: false, url: "/portal/wallet" }).then(() => null, () => null);
}

export async function rejectRefund(session: { userId: string; role: string }, id: string, note: string) {
  const r = await loadInScope(session, id);
  if (!r) return { ok: false as const, status: 404, error: "Request not found." };
  const { data, error } = await db.rpc("reject_wallet_refund", { p_actor: session.userId, p_actor_role: session.role, p_id: id, p_note: note });
  if (error) return { ok: false as const, status: 500, error: "Could not save the decision." };
  if (!data?.ok) return { ok: false as const, status: 409, error: String(data?.error || "Could not save the decision.") };
  await notifyStudent(r.student_id, "Refund not approved", `Your refund of ${formatRupees(r.amount_paise)} was not approved: ${note.trim()}. The money is back in your wallet.`);
  return { ok: true as const };
}

/** Split a refund over the student's Razorpay payments, newest first (pure; exported for tests). */
export function refundParts(amountPaise: number, payments: { paymentId: string; leftPaise: number }[]): { paymentId: string; amountPaise: number }[] {
  const out: { paymentId: string; amountPaise: number }[] = [];
  let left = amountPaise;
  for (const p of payments) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, p.leftPaise));
    if (take > 0) {
      out.push({ paymentId: p.paymentId, amountPaise: take });
      left -= take;
    }
  }
  return left > 0 ? [] : out;
}

export async function approveRefund(session: { userId: string; role: string }, id: string) {
  const r = await loadInScope(session, id);
  if (!r) return { ok: false as const, status: 404, error: "Request not found." };
  if (r.status !== "PENDING") return { ok: false as const, status: 409, error: "This request was already decided." };
  const auth = razorpayAuthHeader();
  if (!auth) return { ok: false as const, status: 500, error: "Razorpay is not set up on the server." };
  // One approval at a time per request (two admins clicking at once must not refund twice).
  if (redis) {
    const got = await redis.set(`refund:lock:${id}`, session.userId, { nx: true, ex: 300 }).catch(() => "OK");
    if (got !== "OK") return { ok: false as const, status: 409, error: "Someone is already approving this request." };
  }
  try {
    const { data: now } = await db.from("wallet_refund_requests").select("status").eq("id", id).maybeSingle();
    if (now?.status !== "PENDING") return { ok: false as const, status: 409, error: "This request was already decided." };
    const { data: tops } = await db
      .from("wallet_topups")
      .select("payment_id, amount_paise, refunded_paise, created_at")
      .eq("student_id", r.student_id)
      .order("created_at", { ascending: false });
    const plan = refundParts(
      Number(r.amount_paise),
      ((tops || []) as any[]).map((t) => ({ paymentId: String(t.payment_id), leftPaise: Number(t.amount_paise) - Number(t.refunded_paise) })),
    );
    if (plan.length === 0) return { ok: false as const, status: 409, error: "The student's payments do not cover this amount." };
    const parts: { payment_id: string; amount_paise: number; refund_id: string }[] = [];
    let failure: string | null = null;
    for (const p of plan) {
      if (!isSafeId(p.paymentId)) {
        failure = "A payment id is not valid.";
        break;
      }
      const res = await fetch(`https://api.razorpay.com/v1/payments/${p.paymentId}/refund`, {
        method: "POST",
        headers: { Authorization: auth, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: p.amountPaise, speed: "normal", notes: { refundRequestId: id, studentId: r.student_id } }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.id) {
        failure = d?.error?.description || `Razorpay refused the refund of ${formatRupees(p.amountPaise)}.`;
        break;
      }
      parts.push({ payment_id: p.paymentId, amount_paise: p.amountPaise, refund_id: String(d.id) });
    }
    const { data, error } = await db.rpc("complete_wallet_refund", { p_actor: session.userId, p_actor_role: session.role, p_id: id, p_parts: parts, p_error: failure });
    if (error || !data?.ok) {
      console.error("[refunds] complete_wallet_refund", id, error?.message || data?.error, JSON.stringify(parts));
      return { ok: false as const, status: 500, error: "Razorpay accepted the refund but saving it failed. Do not approve again; tell the developer." };
    }
    const refunded = Number(data.refundedPaise) || 0;
    const { data: s } = await db.from("students").select("user_id").eq("id", r.student_id).maybeSingle();
    if (s?.user_id) await cacheDel(`ride:v2:${s.user_id}`).catch(() => false);
    if (data.complete) {
      await notifyStudent(r.student_id, "Refund approved", `${formatRupees(refunded)} is on its way back to the account you paid from. Banks take 5–7 working days.`);
      return { ok: true as const, refundedPaise: refunded, complete: true };
    }
    await notifyStudent(
      r.student_id,
      "Refund only partly done",
      refunded > 0
        ? `${formatRupees(refunded)} is on its way back to you. The rest is back in your wallet.`
        : "The refund could not be made. The money is back in your wallet. Contact the transport office.",
    );
    return { ok: true as const, refundedPaise: refunded, complete: false, error: failure };
  } finally {
    if (redis) await redis.del(`refund:lock:${id}`).catch(() => 0);
  }
}

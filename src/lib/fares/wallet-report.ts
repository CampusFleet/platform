import { db as typedDb } from "@/lib/supabaseClient";
import { studentIdsInScope } from "@/lib/security/campus-scope";
import { isSafeId } from "@/lib/security/safe-id";

/**
 * Wallet report for transport admins (fares plan F8), server-only: what came in and went out of student wallets
 * on the caller's campuses in a date range (IST days), and the rows behind it as CSV. Read-only.
 */
const db = typedDb as any;
const MAX_ROWS = 5000;

export interface WalletReport {
  ready: boolean;
  from: string;
  to: string;
  addedPaise: number;
  ridePaymentsPaise: number;
  chargedPaise: number;
  refundedPaise: number;
  rides: number;
  noShows: number;
  students: number;
  /** true = more than MAX_ROWS rows; totals cover the first MAX_ROWS. */
  truncated: boolean;
  rows: { createdAt: string; studentId: string; studentName: string | null; studentCode: string | null; kind: string; amountPaise: number; note: string | null; paymentId: string | null }[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Range of whole IST days → UTC ISO bounds [from, to). Invalid input → the last 30 days (pure; tested). */
export function reportRange(from?: string | null, to?: string | null, now = Date.now()): { from: string; to: string; fromIso: string; toIso: string } {
  const today = new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10);
  const back = new Date(now + 5.5 * 3600_000 - 29 * 86_400_000).toISOString().slice(0, 10);
  let f = from && DAY.test(from) ? from : back;
  let t = to && DAY.test(to) ? to : today;
  if (f > t) [f, t] = [t, f];
  const toIso = new Date(new Date(`${t}T00:00:00+05:30`).getTime() + 86_400_000).toISOString();
  return { from: f, to: t, fromIso: new Date(`${f}T00:00:00+05:30`).toISOString(), toIso };
}

export async function walletReport(session: { userId: string; role: string }, fromIn?: string | null, toIn?: string | null): Promise<WalletReport> {
  const { from, to, fromIso, toIso } = reportRange(fromIn, toIn);
  const empty: WalletReport = { ready: false, from, to, addedPaise: 0, ridePaymentsPaise: 0, chargedPaise: 0, refundedPaise: 0, rides: 0, noShows: 0, students: 0, truncated: false, rows: [] };
  const allowed = await studentIdsInScope(session);
  const { data, error } = await db
    .from("wallet_ledger")
    .select("created_at, student_id, kind, amount_paise, note, payment_id")
    .in("kind", ["TOPUP", "CHARGE", "REFUND"])
    .gte("created_at", fromIso)
    .lt("created_at", toIso)
    .order("created_at", { ascending: true })
    .limit(MAX_ROWS + 1);
  if (error) return empty;
  const raw = ((data || []) as any[]).filter((r) => !allowed || allowed.has(r.student_id));
  const truncated = raw.length > MAX_ROWS;
  const list = raw.slice(0, MAX_ROWS);
  const ids = Array.from(new Set(list.map((r) => String(r.student_id)))).filter(isSafeId);
  const names = new Map<string, any>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data: s } = await db.from("students_full").select("id, full_name, student_id_code").in("id", ids.slice(i, i + 200));
    for (const row of (s || []) as any[]) names.set(String(row.id), row);
  }
  const rep: WalletReport = { ...empty, ready: true, truncated, students: ids.length };
  for (const r of list) {
    const amt = Number(r.amount_paise) || 0;
    if (r.kind === "TOPUP") {
      if (r.note === "Paid for a ride") rep.ridePaymentsPaise += amt;
      else rep.addedPaise += amt;
    } else if (r.kind === "CHARGE") {
      rep.chargedPaise += amt;
      rep.rides++;
      if (r.note === "No-show") rep.noShows++;
    } else if (r.kind === "REFUND") rep.refundedPaise += amt;
    rep.rows.push({
      createdAt: r.created_at,
      studentId: String(r.student_id),
      studentName: names.get(String(r.student_id))?.full_name ?? null,
      studentCode: names.get(String(r.student_id))?.student_id_code ?? null,
      kind: r.kind,
      amountPaise: amt,
      note: r.note ?? null,
      paymentId: r.payment_id ?? null,
    });
  }
  return rep;
}

/** CSV text (pure; tested). Cells that start with = + - @ are prefixed with ' so spreadsheets do not run them. */
export function walletReportCsv(rep: Pick<WalletReport, "rows">): string {
  const cell = (v: unknown) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["Time (IST)", "Student ID", "Student", "Type", "Amount (₹)", "Note", "Razorpay payment"];
  const kind: Record<string, string> = { TOPUP: "Money in", CHARGE: "Ride charged", REFUND: "Refunded" };
  const lines = rep.rows.map((r) =>
    [
      new Date(r.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
      r.studentCode ?? "",
      r.studentName ?? "",
      kind[r.kind] ?? r.kind,
      (r.amountPaise / 100).toFixed(2),
      r.note ?? "",
      r.paymentId ?? "",
    ]
      .map(cell)
      .join(","),
  );
  return [head.map(cell).join(","), ...lines].join("\n") + "\n";
}

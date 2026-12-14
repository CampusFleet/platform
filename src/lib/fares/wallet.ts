import { db as typedDb } from "@/lib/supabaseClient";
import { writeAudit, systemActor } from "@/lib/audit/log";
import { walletBalanceOf } from "./wallet-shared";

export { WALLET_TOPUP, RIDE_PAYMENT, MIN_TOPUP_RUPEES, MAX_TOPUP_RUPEES } from "./wallet-shared";

/**
 * Student wallet (fares plan F3), server-only. Tables from migration 20261220: wallets (balance + held),
 * wallet_ledger (one row per change), fare_holds (one row per per-trip ride). Money moves only through
 * Postgres functions (credit_wallet, the bus_reservations triggers). Razorpay payments for the wallet carry
 * notes.purpose WALLET_TOPUP or RIDE_PAYMENT and are credited by creditTopup, idempotent per payment id.
 */
const db = typedDb as any;

export interface KeptRide {
  /** Shift name and departure time only (never trip ids). */
  shiftName: string | null;
  date: string;
  departureTime: string | null;
  amountPaise: number;
}

export interface WalletView {
  ready: boolean;
  /** Money usable for new rides (balance − kept aside − unpaid rides). */
  walletBalancePaise: number;
  /** Raw balance and the part kept aside for assigned rides (for the short-amount calculation). */
  balancePaise: number;
  heldPaise: number;
  /** Fares of rides already taken that were not paid. */
  duesPaise: number;
  kept: KeptRide[];
  ledger: { id: string; kind: string; amountPaise: number; balanceAfter: number; note: string | null; createdAt: string }[];
}

const NOT_READY: WalletView = { ready: false, walletBalancePaise: 0, balancePaise: 0, heldPaise: 0, duesPaise: 0, kept: [], ledger: [] };

export async function getWallet(studentId: string): Promise<WalletView> {
  const [w, l, d, k] = await Promise.all([
    db.from("wallets").select("balance_paise, held_paise").eq("student_id", studentId).maybeSingle(),
    db.from("wallet_ledger").select("id, kind, amount_paise, balance_after, note, created_at").eq("student_id", studentId).order("created_at", { ascending: false }).limit(50),
    db.rpc("wallet_dues", { p_student_id: studentId }),
    db.from("fare_holds").select("reservation_id, amount_paise").eq("student_id", studentId).eq("status", "HELD").limit(20),
  ]);
  if (w.error || l.error) return NOT_READY;
  const balance = Number(w.data?.balance_paise) || 0;
  const held = Number(w.data?.held_paise) || 0;
  const dues = Number(d.data) || 0;
  return {
    ready: true,
    balancePaise: balance,
    heldPaise: held,
    duesPaise: dues,
    walletBalancePaise: walletBalanceOf(balance, held, dues),
    kept: await keptRides((k.data || []) as { reservation_id: string; amount_paise: number }[]),
    ledger: (l.data || []).map((r: any) => ({
      id: r.id,
      kind: r.kind,
      amountPaise: Number(r.amount_paise),
      balanceAfter: Number(r.balance_after),
      note: r.note ?? null,
      createdAt: r.created_at,
    })),
  };
}

async function keptRides(holds: { reservation_id: string; amount_paise: number }[]): Promise<KeptRide[]> {
  if (holds.length === 0) return [];
  const { data } = await db
    .from("bus_reservations")
    .select("id, reservation_date, shift:shifts(name, start_time)")
    .in("id", holds.map((h) => h.reservation_id));
  const byId = new Map(((data || []) as any[]).map((r) => [String(r.id), r]));
  return holds
    .map((h) => {
      const r = byId.get(String(h.reservation_id));
      return {
        shiftName: r?.shift?.name ?? null,
        date: r?.reservation_date ?? "",
        departureTime: r?.shift?.start_time ? String(r.shift.start_time).slice(0, 5) : null,
        amountPaise: Number(h.amount_paise) || 0,
      };
    })
    .sort((a, b) => (a.date + (a.departureTime || "")).localeCompare(b.date + (b.departureTime || "")));
}

/**
 * Credit a captured Razorpay payment to the wallet once. purpose TRIP = paid from the pending ride card.
 * Returns null when the migration is missing.
 */
export async function creditTopup(
  studentId: string,
  paymentId: string,
  amountPaise: number,
  source: string,
  purpose: "TOPUP" | "TRIP" = "TOPUP",
): Promise<{ ok: boolean; duplicate?: boolean } | null> {
  const { data, error } = await db.rpc("credit_wallet", { p_student_id: studentId, p_payment_id: paymentId, p_amount_paise: amountPaise, p_purpose: purpose });
  if (error) {
    if (error.code === "PGRST202") return null;
    throw new Error(error.message);
  }
  if (data?.ok && !data.duplicate) {
    await writeAudit(systemActor(source), { action: purpose === "TRIP" ? "WALLET_RIDE_PAYMENT" : "WALLET_TOPUP", entity: "Student", entityId: studentId, newValue: { paymentId, amountPaise } }).catch(() => {});
  }
  return { ok: Boolean(data?.ok), duplicate: Boolean(data?.duplicate) };
}

/**
 * Wallet helpers safe for the browser and the server (no database access). Fares plan F3 / F5.
 * Money is in paise everywhere except what the student types (whole rupees).
 */

export const WALLET_TOPUP = "WALLET_TOPUP";
export const RIDE_PAYMENT = "RIDE_PAYMENT";
/** Razorpay link for the part of the semester pass the wallet cannot cover; the pass is bought right after. */
export const PASS_TOPUP = "PASS_TOPUP";
/** Rupees a student may add at once (Razorpay link amounts). */
export const MIN_TOPUP_RUPEES = 50;
export const MAX_TOPUP_RUPEES = 5000;

/** "₹45", "₹45.50", "₹1,200". */
export function formatRupees(paise: number): string {
  const r = Math.round(Number(paise) || 0) / 100;
  return "₹" + r.toLocaleString("en-IN", { minimumFractionDigits: r % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}

/** A top-up amount the student typed: whole rupees within the limits, else an error message. */
export function checkTopupRupees(value: unknown): { ok: true; rupees: number } | { ok: false; error: string } {
  const n = typeof value === "string" ? Number(value.trim()) : Number(value);
  if (!Number.isInteger(n) || n < MIN_TOPUP_RUPEES || n > MAX_TOPUP_RUPEES) {
    return { ok: false, error: `Enter a whole amount from ₹${MIN_TOPUP_RUPEES} to ₹${MAX_TOPUP_RUPEES}.` };
  }
  return { ok: true, rupees: n };
}

/** The amount to prefill on "Add money" for a short amount: whole rupees, clamped to the limits. */
export function topupPrefillRupees(shortPaise: number | null | undefined): number {
  const r = Math.ceil((Number(shortPaise) || 0) / 100);
  return Math.min(MAX_TOPUP_RUPEES, Math.max(MIN_TOPUP_RUPEES, r));
}

/**
 * Money still needed so a pending ride gets its fare kept aside. credit_wallet → _settle_dues pays unpaid
 * rides first, then pending rides oldest first, so those count before this ride. At least ₹1 (Razorpay minimum).
 */
export function shortAmountPaise(p: { farePaise: number; earlierPendingPaise: number; duesPaise: number; balancePaise: number; heldPaise: number }): number {
  const available = Math.max(0, p.balancePaise - p.heldPaise);
  const need = p.farePaise + p.earlierPendingPaise + p.duesPaise - available;
  return Math.max(100, Math.ceil(need));
}

/** Wallet balance shown to the student: money usable for new rides. */
export function walletBalanceOf(balancePaise: number, heldPaise: number, duesPaise: number): number {
  return Math.max(0, balancePaise - heldPaise - duesPaise);
}

/** Plain label for a wallet history row (wallet_ledger.kind). */
export function ledgerLabel(kind: string, note?: string | null): string {
  switch (kind) {
    case "TOPUP":
      return note === "Paid for a ride" ? "Paid for a ride" : "Money added";
    case "HOLD":
      return note === "Unpaid ride" ? "Kept for an unpaid ride" : "Kept for a ride";
    case "RELEASE":
      if (note === "Covered by the semester pass") return "Ride covered by the pass, money back";
      return note === "Booking removed" ? "Ride removed, money back" : "Ride cancelled, money back";
    case "PASS":
      return "Semester pass bought";
    case "ZONE_UPGRADE":
      return "Zone upgrade paid";
    case "CHARGE":
      if (note === "No-show") return "Ride charged (did not board)";
      if (note === "Cancelled after the cutoff") return "Ride charged (cancelled late)";
      if (note === "Unpaid ride") return "Unpaid ride paid";
      return "Ride charged";
    case "REFUND_HOLD":
      return "Kept for a refund request";
    case "REFUND_RELEASE":
      return "Refund request closed, money back";
    case "REFUND":
      return "Refunded to your account";
    default:
      return "Wallet change";
  }
}

/** Does this history row add money (+), take it out (−), or only set it aside (no sign)? */
export function ledgerSign(kind: string): "+" | "-" | "" {
  if (kind === "TOPUP") return "+";
  if (kind === "CHARGE" || kind === "REFUND" || kind === "PASS" || kind === "ZONE_UPGRADE") return "-";
  return "";
}

export interface PassSplit {
  /** What the pass still costs (semester fee − already paid). */
  feeDuePaise: number;
  /** What the wallet can put towards it: free money + fares kept for rides not taken yet − unpaid rides. */
  fromWalletPaise: number;
  /** What the student pays through Razorpay (0 = the wallet covers it; else at least ₹1, the Razorpay minimum). */
  payNowPaise: number;
}
/**
 * How a pass bought with wallet money splits (same rule as buy_pass_from_wallet, migration 20261227):
 * fares kept for rides not taken yet come back (the pass covers those rides), unpaid rides already taken are
 * paid first, the rest of the free money goes to the pass and Razorpay pays what is left.
 */
export function passSplit(p: { feeDuePaise: number; freePaise: number; coveredHeldPaise: number; duesPaise: number }): PassSplit {
  const due = Math.max(0, Math.round(p.feeDuePaise));
  const usable = Math.max(0, p.freePaise + p.coveredHeldPaise - p.duesPaise);
  const fromWallet = Math.min(due, usable);
  const rest = due - fromWallet;
  return { feeDuePaise: due, fromWalletPaise: fromWallet, payNowPaise: rest > 0 ? Math.max(100, rest) : 0 };
}

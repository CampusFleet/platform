import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabaseClient", () => ({ db: {}, supabaseAdmin: {} }));
import { ledgerLabel, ledgerSign, passSplit } from "@/lib/fares/wallet-shared";
import { purposeOf } from "@/lib/payments/razorpay";
import { paymentMessage } from "@/components/portal/payments/usePayments";

describe("passSplit (pass bought with wallet money)", () => {
  it("the wallet covers the whole pass", () => {
    expect(passSplit({ feeDuePaise: 900_000, freePaise: 1_000_000, coveredHeldPaise: 0, duesPaise: 0 })).toEqual({ feeDuePaise: 900_000, fromWalletPaise: 900_000, payNowPaise: 0 });
  });
  it("fares kept for rides not taken yet count, unpaid rides are kept out", () => {
    expect(passSplit({ feeDuePaise: 10_000, freePaise: 4_000, coveredHeldPaise: 3_000, duesPaise: 2_000 })).toEqual({ feeDuePaise: 10_000, fromWalletPaise: 5_000, payNowPaise: 5_000 });
  });
  it("Razorpay pays at least ₹1", () => {
    expect(passSplit({ feeDuePaise: 10_000, freePaise: 9_950, coveredHeldPaise: 0, duesPaise: 0 }).payNowPaise).toBe(100);
  });
  it("an empty wallet pays nothing towards it", () => {
    expect(passSplit({ feeDuePaise: 10_000, freePaise: 0, coveredHeldPaise: 0, duesPaise: 500 })).toEqual({ feeDuePaise: 10_000, fromWalletPaise: 0, payNowPaise: 10_000 });
  });
});

describe("pass from the wallet: labels and messages", () => {
  it("history rows", () => {
    expect(ledgerLabel("PASS", "Semester pass")).toBe("Semester pass bought");
    expect(ledgerSign("PASS")).toBe("-");
    expect(ledgerLabel("RELEASE", "Covered by the semester pass")).toBe("Ride covered by the pass, money back");
  });
  it("PASS_TOPUP links are recognised", () => {
    expect(purposeOf({ purpose: "PASS_TOPUP" })).toBe("PASS_TOPUP");
  });
  it("payment messages", () => {
    expect(paymentMessage({ purpose: "PASS_TOPUP", amountPaise: 50_000, activated: true })).toBe("Payment of ₹500 received. Your semester pass is active.");
    expect(paymentMessage({ purpose: "PASS_TOPUP", amountPaise: 50_000, activated: false, passError: "Not enough money in your wallet." })).toMatch(/₹500 is in your wallet, but the pass was not bought\. Not enough/);
  });
});

import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabaseClient", () => ({ db: {}, supabaseAdmin: {} }));
import { hasTransportAccess } from "@/lib/fares/student-plan";
import { studentLandingPath } from "@/lib/students/landing";
import {
  checkTopupRupees,
  formatRupees,
  ledgerLabel,
  ledgerSign,
  shortAmountPaise,
  topupPrefillRupees,
  walletBalanceOf,
} from "@/lib/fares/wallet-shared";
import { toPublicPending } from "@/lib/fares/pending-ride";
import { purposeOf } from "@/lib/payments/razorpay";
import { paymentMessage } from "@/components/portal/payments/usePayments";

describe("plan access (F4)", () => {
  it("a valid pass always gives access", () => {
    expect(hasTransportAccess({ passActive: true, perTripEnabled: false, billingMode: null })).toBe(true);
  });
  it("pay per trip gives access only while the campus offers it", () => {
    expect(hasTransportAccess({ passActive: false, perTripEnabled: true, billingMode: "PER_TRIP" })).toBe(true);
    expect(hasTransportAccess({ passActive: false, perTripEnabled: false, billingMode: "PER_TRIP" })).toBe(false);
  });
  it("no pass and no per-trip choice: no access", () => {
    expect(hasTransportAccess({ passActive: false, perTripEnabled: true, billingMode: null })).toBe(false);
    expect(hasTransportAccess({ passActive: false, perTripEnabled: true, billingMode: "SUBSCRIPTION" })).toBe(false);
  });
});

describe("student landing path", () => {
  it("sends students to the portal, the plan choice or onboarding", () => {
    expect(studentLandingPath({ profileDone: true, hasAccess: true })).toBe("/portal");
    expect(studentLandingPath({ profileDone: false, hasAccess: true })).toBe("/portal");
    expect(studentLandingPath({ profileDone: true, hasAccess: false })).toBe("/portal/plan");
    expect(studentLandingPath({ profileDone: false, hasAccess: false })).toBe("/portal/onboarding");
  });
});

describe("wallet helpers (F3)", () => {
  it("formats rupees from paise", () => {
    expect(formatRupees(4500)).toBe("₹45");
    expect(formatRupees(4550)).toBe("₹45.50");
    expect(formatRupees(120000)).toBe("₹1,200");
  });
  it("checks top-up amounts", () => {
    expect(checkTopupRupees("100")).toEqual({ ok: true, rupees: 100 });
    expect(checkTopupRupees(50).ok).toBe(true);
    expect(checkTopupRupees(5000).ok).toBe(true);
    expect(checkTopupRupees(49).ok).toBe(false);
    expect(checkTopupRupees(5001).ok).toBe(false);
    expect(checkTopupRupees("12.5").ok).toBe(false);
    expect(checkTopupRupees("").ok).toBe(false);
  });
  it("prefills at least ₹50, rounded up", () => {
    expect(topupPrefillRupees(4500)).toBe(50);
    expect(topupPrefillRupees(12050)).toBe(121);
    expect(topupPrefillRupees(9_999_999)).toBe(5000);
  });
  it("wallet balance excludes money kept for rides and unpaid rides", () => {
    expect(walletBalanceOf(20000, 4500, 0)).toBe(15500);
    expect(walletBalanceOf(5000, 4500, 1000)).toBe(0);
  });
  it("labels history rows plainly", () => {
    expect(ledgerLabel("TOPUP", "Top-up")).toBe("Money added");
    expect(ledgerLabel("TOPUP", "Paid for a ride")).toBe("Paid for a ride");
    expect(ledgerLabel("CHARGE", "No-show")).toBe("Ride charged (did not board)");
    expect(ledgerLabel("RELEASE", "Ride cancelled in time")).toBe("Ride cancelled, money back");
    expect(ledgerSign("TOPUP")).toBe("+");
    expect(ledgerSign("CHARGE")).toBe("-");
    expect(ledgerSign("HOLD")).toBe("");
  });
});

describe("pending rides (F5)", () => {
  it("short amount covers dues and earlier pending rides first", () => {
    expect(shortAmountPaise({ farePaise: 4500, earlierPendingPaise: 0, duesPaise: 0, balancePaise: 0, heldPaise: 0 })).toBe(4500);
    expect(shortAmountPaise({ farePaise: 4500, earlierPendingPaise: 0, duesPaise: 0, balancePaise: 3000, heldPaise: 0 })).toBe(1500);
    expect(shortAmountPaise({ farePaise: 4500, earlierPendingPaise: 4500, duesPaise: 2000, balancePaise: 5000, heldPaise: 4500 })).toBe(10500);
    expect(shortAmountPaise({ farePaise: 4500, earlierPendingPaise: 0, duesPaise: 0, balancePaise: 4499, heldPaise: 0 })).toBe(100);
  });
  it("the public pending ride has no booking id or bus details", () => {
    const pub = toPublicPending({
      reservationId: "res-1",
      shiftName: "Morning Pick-Up",
      date: "2026-12-15",
      departureTime: "07:45",
      farePaise: 4500,
      shortPaise: 4500,
      cutoffAt: "2026-12-15T01:45:00.000Z",
    })!;
    expect(Object.keys(pub).sort()).toEqual(["cutoffAt", "date", "departureTime", "farePaise", "shiftName", "shortPaise"]);
    expect(JSON.stringify(pub)).not.toMatch(/res-1|bus|trip|seat|conductor/i);
    expect(toPublicPending(null)).toBeNull();
  });
});

describe("payment purposes", () => {
  it("reads the link purpose, defaulting to the pass", () => {
    expect(purposeOf({ purpose: "WALLET_TOPUP" })).toBe("WALLET_TOPUP");
    expect(purposeOf({ purpose: "RIDE_PAYMENT" })).toBe("RIDE_PAYMENT");
    expect(purposeOf({ studentId: "s1" })).toBe("PASS");
    expect(purposeOf(null)).toBe("PASS");
  });
  it("explains each result", () => {
    expect(paymentMessage({ purpose: "WALLET_TOPUP", amountPaise: 10000 })).toBe("₹100 added to your wallet.");
    expect(paymentMessage({ purpose: "RIDE_PAYMENT", amountPaise: 4500, ride: "PAID" })).toMatch(/Ride paid/);
    expect(paymentMessage({ purpose: "RIDE_PAYMENT", amountPaise: 4500, ride: "RELEASED" })).toMatch(/in your wallet/);
    expect(paymentMessage({ purpose: "PASS", activated: true })).toMatch(/pass is active/);
  });
});

import { refundParts } from "@/lib/fares/refunds";
import { reportRange, walletReportCsv } from "@/lib/fares/wallet-report";

describe("refunds (F7)", () => {
  it("splits a refund over payments, newest first", () => {
    const pays = [
      { paymentId: "pay_new", leftPaise: 5000 },
      { paymentId: "pay_old", leftPaise: 20000 },
    ];
    expect(refundParts(3000, pays)).toEqual([{ paymentId: "pay_new", amountPaise: 3000 }]);
    expect(refundParts(8000, pays)).toEqual([
      { paymentId: "pay_new", amountPaise: 5000 },
      { paymentId: "pay_old", amountPaise: 3000 },
    ]);
  });
  it("skips fully refunded payments and refuses when payments do not cover it", () => {
    expect(refundParts(1000, [{ paymentId: "a", leftPaise: 0 }, { paymentId: "b", leftPaise: 1000 }])).toEqual([{ paymentId: "b", amountPaise: 1000 }]);
    expect(refundParts(5000, [{ paymentId: "a", leftPaise: 1000 }])).toEqual([]);
  });
});

describe("wallet report (F8)", () => {
  const now = Date.parse("2026-12-14T10:00:00Z"); // 15:30 IST
  it("defaults to the last 30 IST days and swaps a reversed range", () => {
    expect(reportRange(null, null, now)).toMatchObject({ from: "2026-11-15", to: "2026-12-14" });
    const r = reportRange("2026-12-10", "2026-12-01", now);
    expect(r).toMatchObject({ from: "2026-12-01", to: "2026-12-10" });
    expect(r.fromIso).toBe("2026-11-30T18:30:00.000Z");
    expect(r.toIso).toBe("2026-12-10T18:30:00.000Z");
    expect(reportRange("bad", "2026-12-14; drop", now)).toMatchObject({ from: "2026-11-15", to: "2026-12-14" });
  });
  it("writes CSV that spreadsheets cannot run as formulas", () => {
    const csv = walletReportCsv({
      rows: [{ createdAt: "2026-12-14T02:00:00Z", studentId: "s1", studentName: "=HYPERLINK(\"x\")", studentCode: "21CS01", kind: "TOPUP", amountPaise: 10050, note: "Top-up", paymentId: "pay_1" }],
    });
    const [head, line] = csv.trim().split("\n");
    expect(head).toMatch(/^Time \(IST\),Student ID,Student,Type/);
    expect(line).toContain(`"'=HYPERLINK(""x"")"`);
    expect(line).toContain(",Money in,100.50,Top-up,pay_1");
  });
});

import { inEmptyCheckWindow } from "@/lib/mdvr/headcount";
describe("empty-bus check window", () => {
  it("looks from 3 to 20 minutes after the run ended", () => {
    const end = Date.parse("2026-12-14T10:00:00Z");
    expect(inEmptyCheckWindow(end, end + 2 * 60_000)).toBe(false);
    expect(inEmptyCheckWindow(end, end + 3 * 60_000)).toBe(true);
    expect(inEmptyCheckWindow(end, end + 20 * 60_000)).toBe(true);
    expect(inEmptyCheckWindow(end, end + 21 * 60_000)).toBe(false);
  });
});

import { toRunPlan } from "@/lib/trips/run-plan";
describe("run plans (dynamic_route_plans)", () => {
  it("maps riders per stop and the stops the bus can skip", () => {
    const p = toRunPlan({ status: "PLANNED", stop_sequence: ["A", "B", "C", "CAMP"], demand_per_stop: [0, 2, 0, 0], skipped_stop_ids: ["C"], total_demand: 2 });
    expect(p.riders.get("B")).toBe(2);
    expect(p.riders.get("A")).toBe(0);
    expect(p.skipped.has("C")).toBe(true);
    expect(p.skipped.has("A")).toBe(false);
    expect(p.totalRiders).toBe(2);
  });
  it("an empty row is a plan with nothing skipped", () => {
    const p = toRunPlan({});
    expect(p.skipped.size).toBe(0);
    expect(p.status).toBe("PLANNED");
  });
});

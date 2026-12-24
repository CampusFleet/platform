"use client";
import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Bus, CheckCircle2, ShieldCheck, Wallet } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, LinkButton, PageHeader, useConfirm, useToast } from "@/components/ui";
import { formatRupees } from "@/lib/fares/wallet-shared";
import { perTripBlockedMessage, perTripFareLabel } from "@/lib/fares/zone-fare";
import { startPayment, usePaymentSync, useRazorpayReturn } from "@/components/portal/payments/usePayments";

/** Server-built view model from src/app/portal/plan/page.tsx (no ids). null = not set. */
export interface PlanViewData {
  ready: boolean;
  passActive: boolean;
  passEnabled: boolean;
  /** Pay per trip open to this student (campus allows it and their zone has a per-trip fare). */
  perTripEnabled: boolean;
  /** The campus allows pay per trip, whatever the zone. */
  campusPerTripEnabled: boolean;
  billingMode: "SUBSCRIPTION" | "PER_TRIP" | null;
  /** Semester fee in rupees. */
  fee: number | null;
  /** Per-trip fare of the student's zone, in paise. */
  farePaise: number | null;
  stopName: string | null;
  zoneName: string | null;
  hasAccess: boolean;
  /** Wallet money towards the pass (wallet users only; paise). null = not offered. */
  wallet: {
    feeDuePaise: number;
    walletBalancePaise: number;
    coveredHeldPaise: number;
    duesPaise: number;
    fromWalletPaise: number;
    payNowPaise: number;
  } | null;
}

/**
 * Plan choice (fares plan F4): one card per option the campus offers. Semester pass → Razorpay link, confirmed
 * on return (verify-link) or by the automatic check; pay per trip → saved at once, then the wallet.
 */
export default function PortalPlanView({ plan }: { plan: PlanViewData }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<"pass" | "trip" | "wallet" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { verifying } = useRazorpayReturn((r) => {
    if (r.success && r.activated) setTimeout(() => (window.location.href = "/portal"), 1500);
  });
  usePaymentSync(() => router.refresh());

  const payPass = async () => {
    setBusy("pass");
    setError(null);
    try {
      await startPayment({ callbackPath: "/portal/plan" });
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  const w = plan.wallet;
  /** All from the wallet, or the wallet + a Razorpay payment for the rest (PASS_TOPUP). */
  const payWithWallet = async () => {
    if (!w) return;
    const covered = w.coveredHeldPaise > 0 ? ` ${formatRupees(w.coveredHeldPaise)} kept for rides you have not taken yet comes back first, because the pass covers those rides.` : "";
    const ok = await confirm({
      title: w.payNowPaise > 0 ? `Use ${formatRupees(w.fromWalletPaise)} from your wallet and pay ${formatRupees(w.payNowPaise)}?` : `Pay ${formatRupees(w.feeDuePaise)} from your wallet?`,
      message: `Your semester pass starts today.${covered} Rides you already took stay charged. When the pass ends you go back to pay per trip with your wallet.`,
      confirmLabel: w.payNowPaise > 0 ? `Pay ${formatRupees(w.payNowPaise)}` : "Buy the pass",
    });
    if (!ok) return;
    setBusy("wallet");
    setError(null);
    try {
      if (w.payNowPaise > 0) {
        await startPayment({ purpose: "PASS_TOPUP", callbackPath: "/portal/plan" });
        return;
      }
      const res = await fetch("/api/students/plan/pass", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "WALLET" }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not buy the pass.");
      toast(d.returnedPaise > 0 ? `Your semester pass is active. ${formatRupees(d.returnedPaise)} is back in your wallet.` : "Your semester pass is active.");
      // Full load: the portal layout reads the new access on the server.
      setTimeout(() => (window.location.href = "/portal"), 1200);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  const choosePerTrip = async () => {
    setBusy("trip");
    setError(null);
    try {
      const res = await fetch("/api/students/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "PER_TRIP" }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not save your choice.");
      // Full load: the portal layout reads the new access on the server.
      window.location.href = "/portal/wallet";
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  const onPerTrip = plan.hasAccess && plan.billingMode === "PER_TRIP" && !plan.passActive;
  const nothingOffered = !plan.passEnabled && !plan.campusPerTripEnabled;
  const zoneBlocked = plan.ready && plan.campusPerTripEnabled && !plan.perTripEnabled;

  return (
    <div className="w-full max-w-screen-sm mx-auto space-y-4">
      <PageHeader title="Choose how to pay" description="Pick what suits you. You can see what each option costs before paying." />
      {verifying && <Alert tone="info" title="Confirming your payment…">Keep this page open. It takes a few seconds.</Alert>}
      {error && <Alert tone="danger">{error}</Alert>}
      {!plan.ready && (
        <Alert tone="warning" title="Only the semester pass for now">Pay per trip is being set up by the transport office.</Alert>
      )}

      {nothingOffered ? (
        <Card>
          <EmptyState title="No way to pay is offered yet">Contact the transport office. They decide how students pay on your campus.</EmptyState>
        </Card>
      ) : null}

      {plan.passEnabled && (
        <Card>
          <CardHeader
            icon={<ShieldCheck className="w-5 h-5" />}
            title="Semester pass"
            subtitle="One payment, ride every day of the semester"
            action={plan.passActive ? <Badge tone="green" dot>Active</Badge> : undefined}
          />
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm items-baseline">
            <dt className="text-muted-foreground">Zone</dt>
            <dd className="font-semibold text-foreground text-right truncate">{plan.zoneName || "Not set"}</dd>
            <dt className="text-muted-foreground">Semester fee</dt>
            <dd className="text-xl font-bold text-foreground text-right tabular-nums">
              {plan.fee != null ? `₹${plan.fee.toLocaleString("en-IN")}` : "Not set"}
            </dd>
          </dl>
          {plan.passActive ? (
            <LinkButton href="/portal/payments" variant="secondary" block className="mt-4">
              See pass and receipts
            </LinkButton>
          ) : plan.fee == null ? (
            <p className="mt-4 text-sm text-muted-foreground">The fee for your zone is not set yet. Contact the transport office.</p>
          ) : w && w.feeDuePaise > 0 ? (
            <>
              <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm items-baseline border-t border-border pt-3">
                {w.feeDuePaise !== Math.round(plan.fee * 100) && (
                  <>
                    <dt className="text-muted-foreground">Still to pay</dt>
                    <dd className="font-semibold text-foreground text-right tabular-nums">{formatRupees(w.feeDuePaise)}</dd>
                  </>
                )}
                <dt className="text-muted-foreground">Wallet balance</dt>
                <dd className="font-semibold text-foreground text-right tabular-nums">{formatRupees(w.walletBalancePaise)}</dd>
                {w.coveredHeldPaise > 0 && (
                  <>
                    <dt className="text-muted-foreground">Kept for rides not taken yet</dt>
                    <dd className="font-semibold text-foreground text-right tabular-nums">{formatRupees(w.coveredHeldPaise)}</dd>
                  </>
                )}
              </dl>
              <p className="mt-2 text-sm text-muted-foreground">
                The pass starts as soon as you pay.
                {w.coveredHeldPaise > 0 ? " It covers the rides you booked but have not taken, so the fare kept for them comes back and counts towards the pass." : ""}
                {w.duesPaise > 0 ? ` ${formatRupees(w.duesPaise)} for rides you took but did not pay stays due and is kept out of this.` : ""}
              </p>
              {w.fromWalletPaise > 0 ? (
                <Button block size="lg" className="mt-4" onClick={payWithWallet} loading={busy === "wallet"} disabled={busy !== null || verifying}>
                  <Wallet aria-hidden className="w-4 h-4" />
                  {w.payNowPaise > 0
                    ? `Use ${formatRupees(w.fromWalletPaise)} from wallet + pay ${formatRupees(w.payNowPaise)}`
                    : `Pay ${formatRupees(w.feeDuePaise)} from wallet`}
                </Button>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">Your wallet has no money to put towards the pass yet.</p>
              )}
              <Button block size="lg" variant={w.fromWalletPaise > 0 ? "secondary" : "primary"} className="mt-2" onClick={payPass} loading={busy === "pass"} disabled={busy !== null || verifying}>
                Pay {formatRupees(w.feeDuePaise)} with Razorpay
              </Button>
            </>
          ) : (
            <Button block size="lg" className="mt-4" onClick={payPass} loading={busy === "pass"} disabled={busy !== null || verifying}>
              Pay ₹{plan.fee.toLocaleString("en-IN")} for the semester
            </Button>
          )}
        </Card>
      )}

      {zoneBlocked && (
        <Card className="opacity-80">
          <CardHeader icon={<Bus className="w-5 h-5" />} title="Pay per trip" subtitle="Add money to a wallet and pay for each ride" action={<Badge>Not available</Badge>} />
          <p className="text-sm text-muted-foreground">{perTripBlockedMessage("ZONE_NO_FARE", plan.zoneName)}</p>
        </Card>
      )}
      {plan.ready && !plan.campusPerTripEnabled && (
        <Card className="opacity-80">
          <CardHeader icon={<Bus className="w-5 h-5" />} title="Pay per trip" subtitle="Add money to a wallet and pay for each ride" action={<Badge>Not offered yet</Badge>} />
          <p className="text-sm text-muted-foreground">
            Your campus's transport office has not switched on pay per trip. When they do, you can choose it here instead of the semester pass.
          </p>
        </Card>
      )}

      {plan.perTripEnabled && (
        <Card>
          <CardHeader
            icon={<Bus className="w-5 h-5" />}
            title="Pay per trip"
            subtitle="Add money to your wallet; each ride is paid from it"
            action={onPerTrip ? <Badge tone="green" dot>Your plan</Badge> : undefined}
          />
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm items-baseline">
            <dt className="text-muted-foreground">Your stop</dt>
            <dd className="font-semibold text-foreground text-right truncate">{plan.stopName || "Not set"}</dd>
            <dt className="text-muted-foreground">Fare each way</dt>
            <dd className="text-xl font-bold text-foreground text-right tabular-nums">{perTripFareLabel(plan.farePaise, plan.zoneName) ?? "Fare not set yet"}</dd>
          </dl>
          <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground">
            <li className="flex gap-2"><CheckCircle2 aria-hidden className="w-4 h-4 mt-0.5 shrink-0 text-success" />Your rides are assigned as usual.</li>
            <li className="flex gap-2"><CheckCircle2 aria-hidden className="w-4 h-4 mt-0.5 shrink-0 text-success" />The fare is kept aside from your wallet and charged when you board.</li>
            <li className="flex gap-2"><CheckCircle2 aria-hidden className="w-4 h-4 mt-0.5 shrink-0 text-success" />Not paid by the booking cutoff? The ride is released and nothing is charged.</li>
          </ul>
          {plan.passActive ? (
            <p className="mt-4 text-sm text-muted-foreground">
              {plan.billingMode === "PER_TRIP"
                ? "You have a semester pass, so your rides are free until it ends. Then you go back to pay per trip with your wallet."
                : "You have a semester pass. You can switch to pay per trip when it ends."}
            </p>
          ) : onPerTrip ? (
            <LinkButton href="/portal/wallet" block size="lg" className="mt-4">
              <Wallet aria-hidden className="w-4 h-4" /> Open wallet
            </LinkButton>
          ) : (
            <Button block size="lg" variant={plan.passEnabled ? "secondary" : "primary"} className="mt-4" onClick={choosePerTrip} loading={busy === "trip"} disabled={busy !== null || verifying || !plan.ready}>
              Pay per trip
            </Button>
          )}
        </Card>
      )}
    </div>
  );
}

"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Bus, History, Plus, ShieldCheck, Wallet } from "lucide-react";
import { Alert, Button, Card, CardHeader, EmptyState, Field, Input, LinkButton, PageHeader, Skeleton } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { MAX_TOPUP_RUPEES, MIN_TOPUP_RUPEES, checkTopupRupees, formatRupees, ledgerLabel, ledgerSign, topupPrefillRupees } from "@/lib/fares/wallet-shared";
import { startPayment, usePaymentSync, useRazorpayReturn } from "@/components/portal/payments/usePayments";
import PendingRideCard, { type PendingRideView } from "@/components/portal/PendingRideCard";
import { useAutoTour } from "@/components/tour/TourProvider";
import { STUDENT_WALLET_TOUR_ID, studentWalletTourSteps } from "@/lib/tours/student";
import WalletRefundCard, { type RefundView } from "@/components/portal/WalletRefundCard";
import { guideHref } from "@/lib/guides/guide-href";

interface WalletData {
  ready: boolean;
  walletBalancePaise: number;
  duesPaise: number;
  kept: { shiftName: string | null; date: string; departureTime: string | null; amountPaise: number }[];
  ledger: { id: string; kind: string; amountPaise: number; balanceAfter: number; note: string | null; createdAt: string }[];
}

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

function keptLabel(k: WalletData["kept"][number]): string {
  const when = k.date && k.date !== todayIst() ? `${formatDate(k.date)}, ` : "";
  return `${formatRupees(k.amountPaise)} kept for ${k.shiftName || "a ride"}${k.departureTime ? `, ${when}${k.departureTime}` : ""}`;
}

/**
 * Wallet (fares plan F3). "Wallet balance" = money usable for new rides; money kept for assigned rides and
 * unpaid rides are separate lines, shown only when they apply. Payments are confirmed on return from
 * Razorpay and by a quiet check when the page opens (no webhook).
 */
export default function PortalWalletView() {
  const [data, setData] = useState<WalletData | null>(null);
  const [pending, setPending] = useState<PendingRideView | null>(null);
  const [refunds, setRefunds] = useState<{ requests: RefundView[]; refundablePaise: number }>({ requests: [], refundablePaise: 0 });
  const [pass, setPass] = useState<{ feeDuePaise: number; fromWalletPaise: number; payNowPaise: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [amountError, setAmountError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/students/wallet", { cache: "no-store" });
      const d = await res.json();
      if (!res.ok || !d.success) throw new Error(d.error || "Could not load your wallet.");
      setData(d.wallet);
      setPending(d.pendingRide ?? null);
      if (d.refunds) setRefunds(d.refunds);
      setPass(d.pass ?? null);
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    load();
    const q = new URLSearchParams(window.location.search).get("amount");
    if (q && Number.isFinite(Number(q))) setAmount(String(topupPrefillRupees(Number(q) * 100)));
  }, [load]);

  const { verifying } = useRazorpayReturn(() => load());
  useAutoTour(STUDENT_WALLET_TOUR_ID, studentWalletTourSteps, Boolean(data?.ready) && !verifying);
  usePaymentSync(() => load());

  const addMoney = async () => {
    const c = checkTopupRupees(amount);
    if (!c.ok) {
      setAmountError(c.error);
      return;
    }
    setAmountError(null);
    setPaying(true);
    try {
      await startPayment({ purpose: "WALLET_TOPUP", amountRupees: c.rupees, callbackPath: "/portal/wallet" });
    } catch (e) {
      setAmountError((e as Error).message);
      setPaying(false);
    }
  };

  if (loadError && !data) {
    return (
      <div className="w-full max-w-screen-sm mx-auto space-y-4">
        <PageHeader title="Wallet" />
        <Alert tone="danger" title="Could not load your wallet" action={<Button variant="secondary" onClick={load}>Try again</Button>}>
          {loadError}
        </Alert>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="w-full max-w-screen-sm mx-auto space-y-4" aria-busy="true" aria-label="Loading your wallet">
        <Skeleton className="h-14" />
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-56 rounded-2xl" />
      </div>
    );
  }
  if (!data.ready) {
    return (
      <div className="w-full max-w-screen-sm mx-auto space-y-4">
        <PageHeader title="Wallet" />
        <Card>
          <EmptyState icon={<Wallet className="w-6 h-6" />} title="The wallet is not set up yet">
            The transport office is still setting up pay per trip. Check again later.
          </EmptyState>
        </Card>
      </div>
    );
  }

  return (
    <div className="w-full max-w-screen-sm mx-auto space-y-4">
      <PageHeader
        title="Wallet"
        description="Money for your rides."
        info={{ text: "Add money with Razorpay. Each ride you take is paid from your wallet balance.", href: guideHref("student") }}
      />
      {verifying && <Alert tone="info" title="Confirming your payment…">Keep this page open. It takes a few seconds.</Alert>}

      {pending && (
        <PendingRideCard
          ride={pending}
          onAddMoney={(r) => {
            setAmount(String(r));
            setAmountError(null);
            document.getElementById("add-money")?.scrollIntoView({ behavior: "smooth", block: "center" });
          }}
        />
      )}

      <Card data-tour="student-wallet-balance">
        <CardHeader icon={<Wallet className="w-5 h-5" />} title="Wallet balance" />
        <p className="text-4xl font-bold text-foreground tabular-nums">{formatRupees(data.walletBalancePaise)}</p>
        {(data.kept.length > 0 || data.duesPaise > 0) && (
          <ul className="mt-3 space-y-1.5 text-sm">
            {data.kept.map((k, i) => (
              <li key={i} className="flex gap-2 text-muted-foreground min-w-0">
                <Bus aria-hidden className="w-4 h-4 mt-0.5 shrink-0" />
                <span className="min-w-0">{keptLabel(k)}. Charged when you board.</span>
              </li>
            ))}
            {data.duesPaise > 0 && (
              <li className="flex gap-2 text-danger font-medium">
                <Bus aria-hidden className="w-4 h-4 mt-0.5 shrink-0" />
                <span className="min-w-0">{formatRupees(data.duesPaise)} for unpaid rides. Paid first from your next top-up.</span>
              </li>
            )}
          </ul>
        )}
      </Card>

      {pass && (
        <Card>
          <CardHeader icon={<ShieldCheck className="w-5 h-5" />} title="Switch to the semester pass" subtitle={`${formatRupees(pass.feeDuePaise)} for the semester, starts as soon as you pay`} />
          <p className="text-sm text-muted-foreground">
            {pass.payNowPaise === 0
              ? "Your wallet covers the whole pass."
              : pass.fromWalletPaise > 0
                ? `Use ${formatRupees(pass.fromWalletPaise)} from your wallet and pay ${formatRupees(pass.payNowPaise)} more.`
                : "Pay with Razorpay, or add money to your wallet first."}
            {" "}Rides you booked but have not taken are covered by the pass, and the fare kept for them comes back.
          </p>
          <LinkButton href="/portal/plan" variant="secondary" block className="mt-3">
            See the semester pass
          </LinkButton>
        </Card>
      )}

      <Card id="add-money" data-tour="student-wallet-add">
        <CardHeader icon={<Plus className="w-5 h-5" />} title="Add money" subtitle={`₹${MIN_TOPUP_RUPEES} to ₹${MAX_TOPUP_RUPEES.toLocaleString("en-IN")} at a time`} />
        <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
          <Field label="Amount in rupees" error={amountError} className="flex-1">
            <Input
              inputMode="numeric"
              pattern="[0-9]*"
              placeholder={`${MIN_TOPUP_RUPEES}–${MAX_TOPUP_RUPEES}`}
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, "").slice(0, 5))}
            />
          </Field>
          <Button size="lg" onClick={addMoney} loading={paying} disabled={paying || verifying}>
            Add {checkTopupRupees(amount).ok ? `₹${Number(amount).toLocaleString("en-IN")}` : "money"}
          </Button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {[100, 200, 500, 1000].map((v) => (
            <Button key={v} variant="secondary" size="sm" onClick={() => { setAmount(String(v)); setAmountError(null); }}>
              ₹{v.toLocaleString("en-IN")}
            </Button>
          ))}
        </div>
      </Card>

      <WalletRefundCard walletBalancePaise={data.walletBalancePaise} refundablePaise={refunds.refundablePaise} requests={refunds.requests} onChange={load} />

      <Card data-tour="student-wallet-history">
        <CardHeader icon={<History className="w-5 h-5" />} title="History" />
        {data.ledger.length === 0 ? (
          <p className="text-sm text-muted-foreground">No wallet activity yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.ledger.map((r) => {
              const sign = ledgerSign(r.kind);
              return (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2.5 min-w-0">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">{ledgerLabel(r.kind, r.note)}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(r.createdAt)}</p>
                  </div>
                  <span className={`text-sm font-semibold tabular-nums shrink-0 ${sign === "+" ? "text-success" : sign === "-" ? "text-foreground" : "text-muted-foreground"}`}>
                    {sign}{formatRupees(r.amountPaise)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

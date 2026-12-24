"use client";
import { usePathname } from "next/navigation";

import React from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Send } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, cn } from "@/components/ui";
import type { StaffPayrollRecord } from "../StaffSalaryManagementView";
import { FREQ_LABELS, inr } from "./shared";
import { guideHref } from "@/lib/guides/guide-href";

type Cycle = "ALL" | "DAILY" | "WEEKLY" | "MONTHLY";

export function SalaryBatchRun({
  staffList,
  wizardStep,
  setWizardStep,
  batchCycleFilter,
  setBatchCycleFilter,
  isProcessingBatch,
  batchResults,
  onExecute,
  onViewLedger,
}: {
  staffList: StaffPayrollRecord[];
  wizardStep: 1 | 2 | 3;
  setWizardStep: (s: 1 | 2 | 3) => void;
  batchCycleFilter: Cycle;
  setBatchCycleFilter: (c: Cycle) => void;
  isProcessingBatch: boolean;
  batchResults: any | null;
  onExecute: () => void;
  onViewLedger: () => void;
}) {
  const helpHref = guideHref((usePathname() || "").split("/")[1] || "");
  const inCycle = staffList.filter((s) => batchCycleFilter === "ALL" || s.paymentFrequency === batchCycleFilter);
  const configured = inCycle.filter((s) => s.isPayoutConfigured).length;
  const cycleName = batchCycleFilter === "ALL" ? "All cycles" : FREQ_LABELS[batchCycleFilter];

  return (
    <Card className="space-y-6">
      <CardHeader
        title="Pay a whole cycle"
        subtitle="Pick a cycle, check totals, then send payouts."
        info={{ text: "Payouts are sent through RazorpayX.", href: helpHref }}
        action={<Badge tone="blue">Step {wizardStep} of 3</Badge>}
      />
      <ol className="grid grid-cols-3 gap-2" aria-label="Progress">
        {["Choose cycle", "Check", "Done"].map((label, i) => (
          <li key={label} className="space-y-1">
            <div className={cn("h-2 rounded-full", wizardStep > i ? (i === 2 ? "bg-success" : "bg-primary") : "bg-subtle")} />
            <span className={cn("text-xs", wizardStep === i + 1 ? "font-medium text-foreground" : "text-muted-foreground")}>
              {label}
              {wizardStep === i + 1 && <span className="sr-only"> (current step)</span>}
            </span>
          </li>
        ))}
      </ol>

      {wizardStep === 1 && (
        <div className="space-y-5">
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-foreground">Which pay cycle?</legend>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" role="radiogroup">
              {(["MONTHLY", "WEEKLY", "DAILY"] as const).map((cycle) => {
                const group = staffList.filter((s) => s.paymentFrequency === cycle);
                const total = group.reduce((acc, s) => acc + s.netPayable, 0);
                const selected = batchCycleFilter === cycle;
                return (
                  <button
                    key={cycle}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setBatchCycleFilter(cycle)}
                    className={cn(
                      "p-4 rounded-2xl border text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected ? "border-primary bg-brand-50 dark:bg-brand-950/40" : "border-border bg-card hover:bg-subtle"
                    )}
                  >
                    <span className="block text-base font-semibold text-foreground">
                      {FREQ_LABELS[cycle]}
                      {cycle === "DAILY" && " (today)"}
                    </span>
                    <span className="block text-xs text-muted-foreground mt-1">{group.length} staff</span>
                    <span className="block mt-2 text-sm font-semibold tabular-nums text-foreground">{inr(total)} total</span>
                  </button>
                );
              })}
            </div>
          </fieldset>
          <div className="flex justify-end">
            <Button onClick={() => setWizardStep(2)}>
              Next: check totals
              <ArrowRight aria-hidden className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}

      {wizardStep === 2 && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section className="p-4 rounded-2xl bg-subtle space-y-2" aria-labelledby="batch-ready-title">
              <h3 id="batch-ready-title" className="text-sm font-semibold text-foreground">Payout details</h3>
              {inCycle.length === 0 ? (
                <p className="text-sm text-muted-foreground">No staff in this cycle.</p>
              ) : configured === inCycle.length ? (
                <p className="flex items-center gap-2 text-sm text-success">
                  <CheckCircle2 aria-hidden className="w-4 h-4 shrink-0" />
                  All {inCycle.length} staff have bank or UPI details.
                </p>
              ) : (
                <p className="flex items-center gap-2 text-sm text-warning">
                  <AlertTriangle aria-hidden className="w-4 h-4 shrink-0" />
                  {inCycle.length - configured} of {inCycle.length} staff have no bank or UPI details.
                </p>
              )}
            </section>

            <section className="p-4 rounded-2xl bg-subtle space-y-2 text-sm" aria-labelledby="batch-sum-title">
              <h3 id="batch-sum-title" className="font-semibold text-foreground">Summary: {cycleName}</h3>
              <dl className="space-y-1.5">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Staff</dt>
                  <dd className="font-semibold tabular-nums">{inCycle.length}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Base pay</dt>
                  <dd className="font-semibold tabular-nums">{inr(inCycle.reduce((a, s) => a + s.baseSalary, 0))}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Bonuses</dt>
                  <dd className="font-semibold tabular-nums text-success">+{inr(inCycle.reduce((a, s) => a + s.activeBonusAmount, 0))}</dd>
                </div>
                <div className="flex justify-between gap-2 border-t border-border pt-2 text-base">
                  <dt className="font-semibold">Total to send</dt>
                  <dd className="font-bold tabular-nums text-primary">{inr(inCycle.reduce((a, s) => a + s.netPayable, 0))}</dd>
                </div>
              </dl>
            </section>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2">
            <Button variant="secondary" onClick={() => setWizardStep(1)}>Back</Button>
            <Button variant="success" size="lg" loading={isProcessingBatch} disabled={inCycle.length === 0} onClick={onExecute}>
              {!isProcessingBatch && <Send aria-hidden className="w-4 h-4" />}
              {isProcessingBatch ? "Sending payouts" : "Send payouts"}
            </Button>
          </div>
        </div>
      )}

      {wizardStep === 3 && batchResults && (
        <div className="space-y-5">
          <Alert tone="success" title="Payouts sent">
            {batchResults.message}
            <span className="block mt-1 text-2xl font-bold tabular-nums text-foreground">
              {inr(batchResults.summary?.totalDisbursedInr ?? 0)} sent
            </span>
          </Alert>

          <section className="rounded-2xl border border-border overflow-hidden" aria-labelledby="batch-receipts-title">
            <h3 id="batch-receipts-title" className="p-3 bg-subtle text-sm font-semibold text-foreground">Transfers</h3>
            <ul className="max-h-60 overflow-y-auto divide-y divide-border">
              {(batchResults.results ?? []).map((r: any) => (
                <li key={r.payoutRef} className="p-3 flex items-center justify-between gap-3 min-w-0">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-foreground truncate">{r.staffName}</div>
                    <div className="text-xs text-muted-foreground font-mono truncate">
                      {r.payoutRef}
                      {r.gatewayPayoutId ? ` · ${r.gatewayPayoutId}` : ""}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold tabular-nums">{inr(r.netAmount)}</div>
                    <PayoutStatusBadge status={r.status} />
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <div className="flex justify-end">
            <Button onClick={onViewLedger}>See in payout history</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

export function PayoutStatusBadge({ status }: { status?: string }) {
  if (status === "PAID") return <Badge tone="green">Paid</Badge>;
  if (status === "PROCESSING") return <Badge tone="amber">Processing</Badge>;
  if (status === "PENDING") return <Badge tone="amber">Pending</Badge>;
  if (status === "FAILED") return <Badge tone="red">Failed</Badge>;
  return <Badge>{status || "Not set"}</Badge>;
}

"use client";

import React from "react";
import { Printer, FileText } from "lucide-react";
import { formatDate } from "@/lib/utils";
import { Badge, Button, Card, CardHeader, EmptyState } from "@/components/ui";
import { formatCurrency } from "@/lib/utils";

/** "₹12,000", or "Not set" when the amount is missing. */
export function money(amount: unknown) {
  const n = Number(amount);
  return amount === null || amount === undefined || amount === "" || Number.isNaN(n) ? "Not set" : formatCurrency(n);
}

function ledgerStatus(status?: string) {
  if (status === "APPROVED") return <Badge tone="green">Approved</Badge>;
  if (status === "PAID") return <Badge tone="green">Paid</Badge>;
  if (!status) return <Badge>Not set</Badge>;
  const lower = status.replace(/_/g, " ").toLowerCase();
  return <Badge>{lower.charAt(0).toUpperCase() + lower.slice(1)}</Badge>;
}

export function BillingLedger({ payments, submissions }: { payments: any[]; submissions: any[] }) {
  const rows = [
    ...payments.map((p: any) => ({ ...p, _source: "legacy" })),
    ...submissions
      .filter((s: any) => s.status === "APPROVED")
      .map((s: any) => ({
        id: s.id,
        receiptNumber: s.receipt_number,
        studentName: s.student_name || s.students?.full_name,
        planName: s.zone_code ? `Zone: ${s.zone_code}` : "",
        amount: s.amount,
        transactionRef: s.transaction_id || s.transaction_ref,
        createdAt: s.created_at,
        // Real status from the submission (APPROVED); not a hard-coded "PAID".
        status: s.status,
        _source: s.auto_detected ? "razorpay" : "manual",
      })),
  ].sort((a, b) => new Date(b.createdAt || b.created_at).getTime() - new Date(a.createdAt || a.created_at).getTime());

  const thClass = "p-3 text-xs font-medium text-muted-foreground";

  return (
    <Card className="space-y-4">
      <CardHeader
        title="Fee ledger"
        subtitle="Approved payments, newest first."
        action={
          <Button variant="secondary" onClick={() => window.print()}>
            <Printer aria-hidden className="w-4 h-4" />
            Print
          </Button>
        }
      />
      {rows.length === 0 ? (
        <EmptyState icon={<FileText className="w-6 h-6" />} title="No approved payments yet">
          Payments show here after you approve them.
        </EmptyState>
      ) : (
        <>
          <ul className="md:hidden divide-y divide-border -mx-4 sm:-mx-5">
            {rows.map((pay: any) => {
              const ref = pay.transactionRef || pay.transaction_ref;
              return (
                <li key={pay.id} className="px-4 sm:px-5 py-3 space-y-1 min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <p className="text-sm font-semibold text-foreground truncate">{pay.studentName || pay.student_name || "Name not set"}</p>
                    <span className="text-sm font-bold tabular-nums text-foreground shrink-0">{money(pay.amount)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground truncate">
                    {pay.planName || pay.plan_name || "Plan not set"} · {formatDate(pay.createdAt || pay.created_at)}
                  </p>
                  <p className="text-xs text-muted-foreground font-mono truncate">
                    {pay.receiptNumber || pay.receipt_number || "No receipt number"} · {ref || "No reference"}
                  </p>
                  <div className="flex gap-1.5 pt-1">
                    {ledgerStatus(pay.status)}
                    {pay._source === "razorpay" && <Badge tone="blue">Razorpay</Badge>}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="hidden md:block overflow-x-auto -mx-5">
            <table className="w-full text-sm text-left">
              <thead className="bg-subtle border-y border-border">
                <tr>
                  <th className={thClass}>Receipt no.</th>
                  <th className={thClass}>Student</th>
                  <th className={thClass}>Plan</th>
                  <th className={thClass}>Amount</th>
                  <th className={thClass}>Payment reference</th>
                  <th className={thClass}>Date</th>
                  <th className={thClass}>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((pay: any) => {
                  const ref = pay.transactionRef || pay.transaction_ref;
                  const receipt = pay.receiptNumber || pay.receipt_number;
                  return (
                    <tr key={pay.id} className="hover:bg-subtle/50">
                      <td className="p-3 font-mono font-semibold text-primary">{receipt || "Not set"}</td>
                      <td className="p-3 font-medium">
                        <div className="flex items-center gap-1.5">
                          <span>{pay.studentName || pay.student_name || "Not set"}</span>
                          {pay._source === "razorpay" && <Badge tone="blue">Razorpay</Badge>}
                        </div>
                      </td>
                      <td className="p-3 text-muted-foreground">{pay.planName || pay.plan_name || "Not set"}</td>
                      <td className="p-3 font-semibold tabular-nums">{money(pay.amount)}</td>
                      <td className="p-3 font-mono text-xs text-muted-foreground">
                        <div className="flex flex-col gap-0.5">
                          <span>{ref?.startsWith("pay_") ? "Razorpay: " : "Ref: "}{ref || "Not set"}</span>
                          {receipt?.startsWith("order_") && <span>Order: {receipt}</span>}
                        </div>
                      </td>
                      <td className="p-3 text-muted-foreground">{formatDate(pay.createdAt || pay.created_at)}</td>
                      <td className="p-3">{ledgerStatus(pay.status)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

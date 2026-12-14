"use client";
import React, { useState } from "react";
import { Undo2 } from "lucide-react";
import { Badge, Button, Card, CardHeader, Field, Input, Textarea, useConfirm, useToast } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { formatRupees } from "@/lib/fares/wallet-shared";

export interface RefundView {
  id: string;
  amountPaise: number;
  status: "PENDING" | "PAID" | "REJECTED" | "FAILED";
  reason: string | null;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
}

const STATUS: Record<RefundView["status"], { tone: "amber" | "green" | "red"; label: string }> = {
  PENDING: { tone: "amber", label: "Waiting for approval" },
  PAID: { tone: "green", label: "Refunded" },
  REJECTED: { tone: "red", label: "Not approved" },
  FAILED: { tone: "red", label: "Partly refunded" },
};

/**
 * Get wallet money back (fares plan F7). The amount is kept aside until the transport office decides; approved
 * money goes back to the account the student paid from. At most the wallet balance and what was paid in.
 */
export default function WalletRefundCard({
  walletBalancePaise,
  refundablePaise,
  requests,
  onChange,
}: {
  walletBalancePaise: number;
  refundablePaise: number;
  requests: RefundView[];
  onChange: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const maxPaise = Math.min(walletBalancePaise, refundablePaise);
  const maxRupees = Math.floor(maxPaise / 100);
  const waiting = requests.some((r) => r.status === "PENDING");

  const submit = async () => {
    const n = Number(amount);
    if (!Number.isInteger(n) || n < 1) return setError("Enter a whole amount in rupees.");
    if (n > maxRupees) return setError(`You can get back at most ₹${maxRupees.toLocaleString("en-IN")}.`);
    const ok = await confirm({
      title: `Ask for ₹${n.toLocaleString("en-IN")} back?`,
      message: "The amount is kept aside until the transport office decides. Approved money goes back to the account you paid from in 5–7 working days.",
      confirmLabel: "Send request",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/students/wallet/refund", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountRupees: n, reason: reason.trim() || undefined }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not send the request.");
      toast("Refund request sent.");
      setAmount("");
      setReason("");
      onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (maxRupees < 1 && requests.length === 0) return null;

  return (
    <Card>
      <CardHeader icon={<Undo2 className="w-5 h-5" />} title="Get money back" subtitle="Back to the account you paid from, after approval" />
      {waiting ? (
        <p className="text-sm text-muted-foreground">You have a request waiting. You can send another once it is decided.</p>
      ) : maxRupees < 1 ? (
        <p className="text-sm text-muted-foreground">Nothing to get back right now.</p>
      ) : (
        <div className="space-y-3">
          <Field label="Amount in rupees" hint={`Up to ₹${maxRupees.toLocaleString("en-IN")}`} error={error}>
            <Input inputMode="numeric" pattern="[0-9]*" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))} placeholder={`1–${maxRupees}`} />
          </Field>
          <Field label="Reason (optional)">
            <Textarea value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="For example: leaving the hostel bus" />
          </Field>
          <Button variant="secondary" onClick={submit} loading={busy} disabled={busy}>
            Ask for a refund
          </Button>
        </div>
      )}
      {requests.length > 0 && (
        <ul className="mt-4 divide-y divide-border">
          {requests.map((r) => (
            <li key={r.id} className="py-2.5 min-w-0">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-foreground tabular-nums">{formatRupees(r.amountPaise)}</span>
                <Badge tone={STATUS[r.status].tone} dot>{STATUS[r.status].label}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">Asked {formatDate(r.createdAt)}{r.decidedAt ? ` · decided ${formatDate(r.decidedAt)}` : ""}</p>
              {r.decisionNote && <p className="text-xs text-muted-foreground mt-0.5">{r.decisionNote}</p>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Download, RefreshCw, Undo2, Wallet } from "lucide-react";
import { Alert, Badge, Button, IconButton, Card, CardHeader, EmptyState, Field, Input, Sheet, Skeleton, Stat, Textarea, useConfirm, useToast } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { formatRupees } from "@/lib/fares/wallet-shared";

/**
 * Fees and payments → "Wallet" (fares plan F7 / F8): refund requests of students on your campuses (approve =
 * Razorpay refunds, newest payment first; reject = money back to the wallet, with a reason) and the wallet
 * report for a date range with a CSV download.
 */
interface QueueRow {
  id: string;
  amountPaise: number;
  status: "PENDING" | "PAID" | "REJECTED" | "FAILED";
  reason: string | null;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
  studentName: string | null;
  studentCode: string | null;
}
interface Report {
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
  truncated: boolean;
}
const STATUS: Record<QueueRow["status"], { tone: "amber" | "green" | "red"; label: string }> = {
  PENDING: { tone: "amber", label: "Waiting" },
  PAID: { tone: "green", label: "Refunded" },
  REJECTED: { tone: "red", label: "Not approved" },
  FAILED: { tone: "red", label: "Partly refunded" },
};
const istDay = (offsetDays = 0) => new Date(Date.now() + 5.5 * 3600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);

export function BillingWallet() {
  const toast = useToast();
  const confirm = useConfirm();
  const [rows, setRows] = useState<QueueRow[] | null>(null);
  const [ready, setReady] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<QueueRow | null>(null);
  const [note, setNote] = useState("");
  const [from, setFrom] = useState(istDay(-29));
  const [to, setTo] = useState(istDay());
  const [report, setReport] = useState<Report | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);

  const loadQueue = useCallback(async () => {
    try {
      const res = await fetch("/api/transport-admin/wallet-refunds", { cache: "no-store" });
      const d = await res.json();
      if (!res.ok || !d.success) throw new Error(d.error || "Could not load refund requests.");
      setRows(d.rows || []);
      setReady(Boolean(d.ready));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      setRows([]);
    }
  }, []);

  const loadReport = useCallback(async () => {
    setLoadingReport(true);
    try {
      const res = await fetch(`/api/transport-admin/wallet-report?from=${from}&to=${to}`, { cache: "no-store" });
      const d = await res.json();
      if (res.ok && d.success) setReport(d.report);
    } finally {
      setLoadingReport(false);
    }
  }, [from, to]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);
  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const approve = async (r: QueueRow) => {
    const ok = await confirm({
      title: `Refund ${formatRupees(r.amountPaise)} to ${r.studentName || "this student"}?`,
      message: "Razorpay sends the money back to the student's own payments, newest first. This cannot be undone.",
      confirmLabel: "Approve refund",
      destructive: true,
    });
    if (!ok) return;
    setBusyId(r.id);
    try {
      const res = await fetch("/api/transport-admin/wallet-refunds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "APPROVE", id: r.id }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not approve the refund.");
      if (d.complete) toast(`${formatRupees(d.refundedPaise)} refunded.`);
      else toast(`Only ${formatRupees(d.refundedPaise || 0)} was refunded: ${d.error || "Razorpay refused the rest"}. The rest is back in the wallet.`, { tone: "error" });
      await Promise.all([loadQueue(), loadReport()]);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusyId(null);
    }
  };

  const reject = async () => {
    if (!rejecting) return;
    if (note.trim().length < 3) {
      toast("Give a reason the student will see.", { tone: "error" });
      return;
    }
    setBusyId(rejecting.id);
    try {
      const res = await fetch("/api/transport-admin/wallet-refunds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REJECT", id: rejecting.id, note: note.trim() }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not save the decision.");
      toast("Request not approved. The money is back in the student's wallet.");
      setRejecting(null);
      setNote("");
      await loadQueue();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusyId(null);
    }
  };

  const pending = (rows || []).filter((r) => r.status === "PENDING");
  const decided = (rows || []).filter((r) => r.status !== "PENDING");

  return (
    <div className="space-y-4">
      {!ready && <Alert tone="warning" title="Database update needed">Apply migration 20261220_fares_wallet.sql to use wallets and refunds.</Alert>}
      {error && <Alert tone="danger">{error}</Alert>}

      <Card>
        <CardHeader
          icon={<Undo2 className="w-5 h-5" />}
          title={`Refund requests (${pending.length} waiting)`}
          subtitle="Approved money goes back to the student's Razorpay payments"
          action={
            <IconButton label="Reload refund requests" icon={<RefreshCw aria-hidden className="w-4 h-4" />} onClick={loadQueue} />
          }
        />
        {rows === null ? (
          <Skeleton className="h-24" />
        ) : pending.length === 0 ? (
          <EmptyState title="No refund requests waiting">Students ask from their wallet page.</EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {pending.map((r) => (
              <li key={r.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-foreground truncate">
                    {r.studentName || "Name not set"}
                    {r.studentCode ? <span className="font-normal text-muted-foreground"> · {r.studentCode}</span> : null}
                  </p>
                  <p className="text-xs text-muted-foreground">Asked {formatDate(r.createdAt)}{r.reason ? ` · “${r.reason}”` : ""}</p>
                </div>
                <span className="text-base font-bold tabular-nums text-foreground">{formatRupees(r.amountPaise)}</span>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => approve(r)} loading={busyId === r.id} disabled={busyId !== null}>
                    Approve
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => { setRejecting(r); setNote(""); }} disabled={busyId !== null}>
                    Reject
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {decided.length > 0 && (
          <details className="mt-3">
            <summary className="text-sm font-medium text-primary cursor-pointer py-2">Recently decided ({decided.length})</summary>
            <ul className="divide-y divide-border">
              {decided.map((r) => (
                <li key={r.id} className="py-2.5 flex items-center justify-between gap-3 min-w-0">
                  <div className="min-w-0">
                    <p className="text-sm text-foreground truncate">{r.studentName || "Name not set"}</p>
                    <p className="text-xs text-muted-foreground truncate">{r.decidedAt ? formatDate(r.decidedAt) : ""}{r.decisionNote ? ` · ${r.decisionNote}` : ""}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-sm tabular-nums">{formatRupees(r.amountPaise)}</span>
                    <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      <Card>
        <CardHeader icon={<Wallet className="w-5 h-5" />} title="Wallet report" subtitle="Students on your campuses, by day (IST)" />
        <div className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_auto] gap-3 sm:items-end">
          <Field label="From">
            <Input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <Input type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
          </Field>
          <a
            href={`/api/transport-admin/wallet-report?from=${from}&to=${to}&format=csv`}
            className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Download aria-hidden className="w-4 h-4" /> Download CSV
          </a>
        </div>
        {loadingReport && !report ? (
          <Skeleton className="h-24 mt-4" />
        ) : report ? (
          <>
            <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Stat label="Money added" value={formatRupees(report.addedPaise)} />
              <Stat label="Paid for rides" value={formatRupees(report.ridePaymentsPaise)} hint="From the pending ride card" />
              <Stat label="Rides charged" value={formatRupees(report.chargedPaise)} hint={`${report.rides} rides · ${report.noShows} no-shows`} />
              <Stat label="Refunded" value={formatRupees(report.refundedPaise)} />
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{report.students} students. {report.truncated ? "Only the first 5,000 rows are counted; choose fewer days." : ""}</p>
          </>
        ) : null}
      </Card>

      <Sheet
        open={rejecting !== null}
        onClose={() => setRejecting(null)}
        title="Reject refund request"
        footer={
          <div className="flex gap-2 justify-end">
            <Button variant="secondary" onClick={() => setRejecting(null)}>Cancel</Button>
            <Button variant="danger" onClick={reject} loading={busyId === rejecting?.id}>Reject</Button>
          </div>
        }
      >
        <p className="text-sm text-muted-foreground mb-3">
          {rejecting ? `${formatRupees(rejecting.amountPaise)} goes back into ${rejecting.studentName || "the student"}'s wallet.` : ""}
        </p>
        <Field label="Reason the student will see" required>
          <Textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="For example: rides this month are still being settled" />
        </Field>
      </Sheet>
    </div>
  );
}

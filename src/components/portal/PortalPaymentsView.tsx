"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CreditCard, Printer, ShieldCheck } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { formatCurrency, formatDate } from "@/lib/utils";
import { useAutoTour } from "@/components/tour/TourProvider";
import { STUDENT_PAYMENTS_TOUR_ID, studentPaymentsTourSteps } from "@/lib/tours/student";

/** Server-built view model from src/app/portal/payments/page.tsx. null means "not set". */
export interface PaymentsData {
  studentId: string | null;
  fullName: string | null;
  isActive: boolean;
  expiry: string | null;
  zoneName: string | null;
  stopName: string | null;
  routeName: string | null;
  fee: number | null;
  paid: number;
  due: number | null;
  history: { id: string; createdAt: string | null; amount: number; status: string; reference: string | null }[];
}

const STATUS_TONE: Record<string, "green" | "red" | "amber"> = { APPROVED: "green", COMPLETED: "green", REJECTED: "red" };
const STATUS_LABEL: Record<string, string> = { APPROVED: "Approved", COMPLETED: "Paid", REJECTED: "Rejected", PENDING: "Pending" };

function daysLeft(expiry: string | null): number | null {
  if (!expiry) return null;
  const ms = new Date(expiry).getTime() - Date.now();
  return Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 86_400_000)) : null;
}

export default function PortalPaymentsView({ data }: { data: PaymentsData }) {
  const [verifying, setVerifying] = useState(false);
  const [paying, setPaying] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  useAutoTour(STUDENT_PAYMENTS_TOUR_ID, studentPaymentsTourSteps, !verifying);

  // Return from Razorpay hosted checkout
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const paymentId = p.get("razorpay_payment_id");
    const linkId = p.get("razorpay_payment_link_id");
    const sig = p.get("razorpay_signature");
    if (!paymentId || !linkId || !sig) return;
    setVerifying(true);
    fetch("/api/payments/razorpay/verify-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        razorpay_payment_id: paymentId,
        razorpay_payment_link_id: linkId,
        razorpay_payment_link_reference_id: p.get("razorpay_payment_link_reference_id"),
        razorpay_payment_link_status: p.get("razorpay_payment_link_status"),
        razorpay_signature: sig,
      }),
    })
      .then((r) => r.json())
      .then((d) => {
        window.history.replaceState({}, document.title, window.location.pathname);
        if (d.success) {
          setNotice({ ok: true, text: "Payment received. Your pass is active." });
          setTimeout(() => window.location.reload(), 1500);
        } else {
          setNotice({ ok: false, text: d.error || "We could not confirm the payment. If money was taken, it will appear here within a few minutes." });
        }
      })
      .catch(() => setNotice({ ok: false, text: "Network error while confirming the payment. Check this page again before paying twice." }))
      .finally(() => setVerifying(false));
  }, []);

  const pay = async () => {
    if (!data.studentId) return;
    setPaying(true);
    setNotice(null);
    try {
      const res = await fetch("/api/payments/razorpay/create-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: data.studentId, callbackPath: "/portal/payments" }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success || !d.short_url) throw new Error(d.error || "Could not start the payment.");
      window.location.href = d.short_url;
    } catch (e) {
      setNotice({ ok: false, text: (e as Error).message });
      setPaying(false);
    }
  };

  const left = daysLeft(data.expiry);
  const expired = data.expiry ? left === 0 : false;

  const statusBadge = data.isActive ? (
    <Badge tone="green" dot>Active{left != null ? ` · ${left} days left` : ""}</Badge>
  ) : expired ? (
    <Badge tone="amber" dot>Expired</Badge>
  ) : (
    <Badge tone="red" dot>Not active</Badge>
  );

  return (
    <div className="w-full max-w-screen-sm mx-auto space-y-4">
      <PageHeader title="Pass and payments" description="Semester bus pass, fees and receipts" actions={<span data-tour="student-pay-status">{statusBadge}</span>} />

      {verifying && (
        <Alert tone="info" title="Confirming your payment…">Keep this page open. It takes a few seconds.</Alert>
      )}
      {notice && <Alert tone={notice.ok ? "success" : "danger"}>{notice.text}</Alert>}

      <Card data-tour="student-pay-pass">
        <CardHeader icon={<ShieldCheck className="w-5 h-5" />} title="Semester pass" subtitle={data.fullName || undefined} />
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Valid until</dt>
          <dd className="font-semibold text-foreground text-right">{data.expiry ? formatDate(data.expiry) : "Not set"}</dd>
          <dt className="text-muted-foreground">Zone</dt>
          <dd className="font-semibold text-foreground text-right truncate">{data.zoneName || "Not set"}</dd>
          <dt className="text-muted-foreground">Pickup stop</dt>
          <dd className="font-semibold text-foreground text-right truncate">{data.stopName || "Not set"}</dd>
          <dt className="text-muted-foreground">Route</dt>
          <dd className="font-semibold text-foreground text-right truncate">{data.routeName || "Not set"}</dd>
        </dl>
        {data.isActive && (
          <Button variant="secondary" className="mt-4" onClick={() => window.print()}>
            <Printer aria-hidden className="w-4 h-4" /> Print
          </Button>
        )}
      </Card>

      <Card data-tour="student-pay-fees">
        <CardHeader icon={<CreditCard className="w-5 h-5" />} title="Fees" />
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm items-baseline">
          <dt className="text-muted-foreground">Semester fee</dt>
          <dd className="font-semibold text-foreground text-right tabular-nums">{data.fee != null ? formatCurrency(data.fee) : "Not set"}</dd>
          <dt className="text-muted-foreground">Paid</dt>
          <dd className="font-semibold text-foreground text-right tabular-nums">{formatCurrency(data.paid)}</dd>
          <dt className="text-muted-foreground">Due</dt>
          <dd className="text-2xl font-bold text-foreground text-right tabular-nums">{data.due != null ? formatCurrency(data.due) : "Not set"}</dd>
        </dl>
        {data.fee == null && (
          <Alert tone="warning" className="mt-3">Your fee is not set yet. Contact the transport office.</Alert>
        )}
        {data.due != null && data.due > 0 && (
          <Button data-tour="student-pay-button" block size="lg" className="mt-4" onClick={pay} loading={paying} disabled={!data.studentId || verifying}>
            Pay {formatCurrency(data.due)}
          </Button>
        )}
        {!data.isActive && (
          <Link
            href="/portal/onboarding"
            className="mt-2 flex items-center justify-center h-11 rounded-xl text-sm font-semibold text-primary hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Change details or pickup stop
          </Link>
        )}
      </Card>

      <Card data-tour="student-pay-history">
        <CardHeader title="Payment history" />
        {data.history.length === 0 ? (
          <EmptyState title="No payments yet">Payments you make show here with their receipt number.</EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {data.history.map((h) => (
              <li key={h.id} className="py-3 flex items-center justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-foreground tabular-nums">{formatCurrency(h.amount)}</div>
                  <div className="text-xs text-muted-foreground truncate">
                    {h.createdAt ? new Date(h.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "Date not set"}
                    {h.reference ? ` · ${h.reference}` : ""}
                  </div>
                </div>
                <Badge tone={STATUS_TONE[h.status] || "amber"}>{STATUS_LABEL[h.status] ?? h.status}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

"use client";

import React from "react";
import { CheckCheck, CheckCircle2, Copy, ExternalLink, RefreshCw, X } from "lucide-react";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { Badge, Button, Field, IconButton, Select, Sheet, Textarea, cn } from "@/components/ui";
import { FeeStatusBadge, StudentAvatar, rupees } from "./shared";

export const REJECT_PRESETS = [
  "Payment ID not found on Razorpay live gateway",
  "Transaction reference / UTR not found on institution bank account",
  "Partial amount submitted (CampusFleet requires full term fee)",
  "Duplicate transaction reference (already credited)",
  "Unreadable or invalid receipt attachment",
  "Incorrect student account selected",
];

export function FeeInspectSheet({
  sub,
  onClose,
  copiedId,
  onCopy,
  onPreviewImage,
  reverifyingId,
  actionLoadingId,
  onReverify,
  onApprove,
  onReject,
}: {
  sub: any | null;
  onClose: () => void;
  copiedId: string | null;
  onCopy: (text: string, key: string) => void;
  onPreviewImage: (url: string) => void;
  reverifyingId: string | null;
  actionLoadingId: string | null;
  onReverify: (sub: any) => void;
  onApprove: (sub: any) => void;
  onReject: (sub: any) => void;
}) {
  const name = sub ? sub.full_name || sub.student_name || "Name not set" : "";
  return (
    <Sheet
      open={!!sub}
      onClose={onClose}
      title="Payment details"
      className="sm:max-w-xl"
      footer={
        sub && (
          <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2">
            {sub.transaction_id?.startsWith("pay_") && (
              <Button variant="secondary" loading={reverifyingId === sub.id} onClick={() => onReverify(sub)}>
                {reverifyingId !== sub.id && <RefreshCw aria-hidden className="w-4 h-4" />}
                Check with Razorpay
              </Button>
            )}
            {sub.status === "PENDING_APPROVAL" ? (
              <>
                <Button variant="secondary" className="sm:flex-1 text-danger" disabled={actionLoadingId === sub.id} onClick={() => onReject(sub)}>
                  <X aria-hidden className="w-4 h-4" />
                  Reject
                </Button>
                <Button variant="success" className="sm:flex-1" loading={actionLoadingId === sub.id} onClick={() => onApprove(sub)}>
                  <CheckCircle2 aria-hidden className="w-4 h-4" />
                  Approve and issue pass
                </Button>
              </>
            ) : (
              <div className="sm:flex-1 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                Status: <FeeStatusBadge sub={sub} />
              </div>
            )}
          </div>
        )
      }
    >
      {sub && (
        <div className="space-y-5">
          <div className="p-3 rounded-xl bg-subtle flex items-center gap-3 min-w-0">
            <StudentAvatar url={sub.photo_url} name={name} size="lg" />
            <div className="min-w-0">
              <p className="text-base font-semibold text-foreground truncate">{name}</p>
              <p className="text-xs text-muted-foreground">
                Roll no. <span className="font-mono text-foreground">{sub.student_id_code || "Not set"}</span>
                {sub.department && ` · ${sub.department}`}
              </p>
              {(sub.email || sub.phone) && (
                <p className="text-xs text-muted-foreground truncate">{[sub.email, sub.phone].filter(Boolean).join(" · ")}</p>
              )}
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-xl border border-border min-w-0">
              <dt className="text-xs text-muted-foreground">Route</dt>
              <dd className="text-sm font-medium text-foreground truncate">{sub.primary_route_name || "Not set"}</dd>
            </div>
            <div className="p-3 rounded-xl border border-border min-w-0">
              <dt className="text-xs text-muted-foreground">Boarding stop</dt>
              <dd className="text-sm font-medium text-foreground truncate">{sub.primary_stop_name || "Not set"}</dd>
            </div>
          </dl>

          <section aria-labelledby="fee-ledger-title" className="space-y-2">
            <h3 id="fee-ledger-title" className="text-sm font-semibold text-foreground">Term fee</h3>
            <dl className="grid grid-cols-3 gap-2 text-center">
              {[
                { label: "Due", value: rupees(sub.total_fee_due), cls: "text-foreground" },
                { label: "Paid", value: rupees(sub.total_fee_paid), cls: "text-success" },
                { label: "This payment", value: rupees(sub.amount), cls: "text-primary" },
              ].map((d) => (
                <div key={d.label} className="p-2.5 rounded-xl bg-subtle min-w-0">
                  <dt className="text-xs text-muted-foreground">{d.label}</dt>
                  <dd className={cn("text-sm font-semibold tabular-nums truncate", d.cls)}>{d.value}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section aria-labelledby="fee-gateway-title" className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 id="fee-gateway-title" className="text-sm font-semibold text-foreground">Payment reference</h3>
              {sub.auto_detected && <Badge tone="blue">Confirmed by webhook</Badge>}
            </div>
            <dl className="space-y-1.5 text-sm">
              <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-subtle min-w-0">
                <dt className="text-muted-foreground shrink-0">Razorpay payment ID</dt>
                <dd className="flex items-center gap-1 min-w-0">
                  <span className="font-mono text-foreground truncate">{sub.transaction_id || "Not set"}</span>
                  {sub.transaction_id && (
                    <IconButton
                      size="sm"
                      label="Copy payment ID"
                      icon={copiedId === "drawer-txn" ? <CheckCheck className="w-4 h-4 text-success" /> : <Copy className="w-4 h-4" />}
                      onClick={() => onCopy(sub.transaction_id, "drawer-txn")}
                    />
                  )}
                </dd>
              </div>
              {sub.receipt_number && (
                <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-subtle min-w-0">
                  <dt className="text-muted-foreground shrink-0">Receipt or order</dt>
                  <dd className="font-mono text-foreground truncate">{sub.receipt_number}</dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-subtle">
                <dt className="text-muted-foreground">Submitted</dt>
                <dd className="text-foreground">{new Date(sub.created_at).toLocaleString()}</dd>
              </div>
              {sub.reviewed_by && (
                <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-subtle">
                  <dt className="text-muted-foreground">Reviewed by</dt>
                  <dd className="text-foreground">{sub.reviewed_by}</dd>
                </div>
              )}
            </dl>
            {sub.transaction_id?.startsWith("pay_") && (
              <a
                href={`https://dashboard.razorpay.com/app/payments/${sub.transaction_id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle inline-flex items-center justify-center gap-2 w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Open in Razorpay
                <ExternalLink aria-hidden className="w-4 h-4" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            )}
          </section>

          {sub.receipt_url && (
            <section aria-labelledby="fee-receipt-title" className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 id="fee-receipt-title" className="text-sm font-semibold text-foreground">Uploaded receipt</h3>
                <Button size="sm" variant="ghost" className="text-primary" onClick={() => onPreviewImage(sub.receipt_url)}>
                  Full size
                </Button>
              </div>
              <button
                type="button"
                onClick={() => onPreviewImage(sub.receipt_url)}
                aria-label="View receipt full size"
                className="w-full h-48 rounded-xl overflow-hidden border border-border bg-subtle flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <img src={getSafePhotoUrl(sub.receipt_url)} alt="" className="w-full h-full object-contain" />
              </button>
            </section>
          )}
        </div>
      )}
    </Sheet>
  );
}

export function FeeRejectSheet({
  open,
  sub,
  onClose,
  preset,
  onPreset,
  notes,
  onNotes,
  onConfirm,
  loading,
}: {
  open: boolean;
  sub: any | null;
  onClose: () => void;
  preset: string;
  onPreset: (v: string) => void;
  notes: string;
  onNotes: (v: string) => void;
  onConfirm: () => void;
  loading: boolean;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Reject payment"
      role="alertdialog"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="danger" loading={loading} onClick={onConfirm}>
            <X aria-hidden className="w-4 h-4" />
            Reject payment
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {sub ? (
            <>
              {rupees(sub.amount)} from <span className="font-medium text-foreground">{sub.full_name || sub.student_name || "name not set"}</span>.{" "}
            </>
          ) : null}
          The student is asked to pay their term balance again.
        </p>
        <Field label="Reason">
          <Select value={preset} onChange={(e) => onPreset(e.target.value)}>
            {REJECT_PRESETS.map((p) => <option key={p} value={p}>{p}</option>)}
          </Select>
        </Field>
        <Field label="Internal note (optional)">
          <Textarea
            value={notes}
            onChange={(e) => onNotes(e.target.value)}
            placeholder="Checked ICICI statement for 2 Nov, no credit seen"
            rows={2}
          />
        </Field>
      </div>
    </Sheet>
  );
}

export function ReceiptPreviewSheet({ url, onClose }: { url: string | null; onClose: () => void }) {
  return (
    <Sheet open={!!url} onClose={onClose} title="Payment receipt" className="sm:max-w-3xl">
      {url && (
        <div className="rounded-xl overflow-hidden flex items-center justify-center bg-subtle">
          <img src={getSafePhotoUrl(url)} alt="Payment receipt uploaded by the student" className="max-w-full max-h-[75dvh] object-contain" />
        </div>
      )}
    </Sheet>
  );
}

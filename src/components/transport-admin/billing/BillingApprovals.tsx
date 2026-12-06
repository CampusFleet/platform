"use client";

import React from "react";
import { Check, CheckCircle2, Eye, RefreshCw, X } from "lucide-react";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Badge, Button, Card, CardHeader, EmptyState, Skeleton } from "@/components/ui";

export function submissionStatusBadge(status?: string) {
  if (status === "APPROVED") return <Badge tone="green"><CheckCircle2 aria-hidden className="w-3 h-3" />Approved</Badge>;
  if (status === "REJECTED") return <Badge tone="red"><X aria-hidden className="w-3 h-3" />Rejected</Badge>;
  if (status === "PENDING_APPROVAL") return <Badge tone="amber">Waiting for review</Badge>;
  if (!status) return <Badge>Not set</Badge>;
  const lower = status.replace(/_/g, " ").toLowerCase();
  return <Badge>{lower.charAt(0).toUpperCase() + lower.slice(1)}</Badge>;
}

/** Amount as stored, or "Not set". Never fall back to a default fee. */
export function money(amount: unknown) {
  const n = Number(amount);
  return amount === null || amount === undefined || amount === "" || Number.isNaN(n) ? "Not set" : formatCurrency(n);
}

export function BillingApprovals({
  submissions,
  pendingCount,
  isLoading,
  actionLoadingId,
  onRefresh,
  onPreview,
  onApprove,
  onReject,
}: {
  submissions: any[];
  pendingCount: number;
  isLoading: boolean;
  actionLoadingId: string | null;
  onRefresh: () => void;
  onPreview: (url: string) => void;
  onApprove: (sub: any) => void;
  onReject: (sub: any) => void;
}) {
  const thClass = "p-3 text-xs font-medium text-muted-foreground";
  return (
    <Card className="space-y-4">
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            Payments to review
            {pendingCount > 0 && <Badge tone="amber">{pendingCount} waiting</Badge>}
          </span>
        }
        subtitle="Check the receipt and bank reference, then approve to unlock the student's pass."
        action={
          <Button variant="secondary" onClick={onRefresh} loading={isLoading}>
            {!isLoading && <RefreshCw aria-hidden className="w-4 h-4" />}
            Refresh
          </Button>
        }
      />

      {isLoading && submissions.length === 0 ? (
        <div className="space-y-2" aria-busy>
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : submissions.length === 0 ? (
        <EmptyState icon={<CheckCircle2 className="w-6 h-6" />} title="No payment submissions">
          Student payments appear here once they are submitted.
        </EmptyState>
      ) : (
        <>
          <ul className="lg:hidden divide-y divide-border -mx-4 sm:-mx-5">
            {submissions.map((sub: any) => (
              <li key={sub.id} className="px-4 sm:px-5 py-4 space-y-3 min-w-0">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground truncate">
                      {sub.student_name || sub.students?.full_name || "Name not set"}
                    </p>
                    <p className="text-xs text-muted-foreground truncate">
                      {sub.zone_code || "Zone not set"} · {sub.stop_name || sub.students?.primary_stop_name || "Stop not set"}
                    </p>
                  </div>
                  {submissionStatusBadge(sub.status)}
                </div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted-foreground">Amount</dt>
                  <dd className="text-foreground font-semibold tabular-nums">{money(sub.amount)}</dd>
                  <dt className="text-muted-foreground">Method</dt>
                  <dd className="text-foreground">{sub.payment_method || "Not set"}</dd>
                  <dt className="text-muted-foreground">Reference</dt>
                  <dd className="text-foreground font-mono truncate">{sub.transaction_ref || sub.transaction_id || "Not set"}</dd>
                  <dt className="text-muted-foreground">Submitted</dt>
                  <dd className="text-foreground">{formatDate(sub.created_at)}</dd>
                </dl>
                <SubmissionActions
                  sub={sub}
                  busy={actionLoadingId === sub.id}
                  onPreview={onPreview}
                  onApprove={onApprove}
                  onReject={onReject}
                />
              </li>
            ))}
          </ul>

          <div className="hidden lg:block overflow-x-auto -mx-5">
            <table className="w-full text-sm text-left">
              <thead className="bg-subtle border-y border-border">
                <tr>
                  <th className={thClass}>Student</th>
                  <th className={thClass}>Zone and stop</th>
                  <th className={thClass}>Amount</th>
                  <th className={thClass}>Bank reference</th>
                  <th className={thClass}>Receipt</th>
                  <th className={thClass}>Status</th>
                  <th className={`${thClass} text-right`}>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {submissions.map((sub: any) => {
                  const isPending = sub.status === "PENDING_APPROVAL";
                  const isActioning = actionLoadingId === sub.id;
                  return (
                    <tr key={sub.id} className="hover:bg-subtle/50 align-top">
                      <td className="p-3 font-semibold text-foreground">
                        {sub.student_name || sub.students?.full_name || "Not set"}
                      </td>
                      <td className="p-3">
                        <div className="font-medium text-foreground">{sub.zone_code || "Not set"}</div>
                        <div className="text-xs text-muted-foreground truncate max-w-[12rem]">
                          {sub.stop_name || sub.students?.primary_stop_name || "Stop not set"}
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold tabular-nums text-foreground">{money(sub.amount)}</div>
                        <div className="text-xs text-muted-foreground">{sub.payment_method || "Method not set"}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-mono text-xs text-foreground">{sub.transaction_ref || sub.transaction_id || "Not set"}</div>
                        <div className="text-xs text-muted-foreground">{formatDate(sub.created_at)}</div>
                      </td>
                      <td className="p-3">
                        {sub.receipt_url ? (
                          <Button size="sm" variant="secondary" onClick={() => onPreview(sub.receipt_url)}>
                            <Eye aria-hidden className="w-4 h-4" />
                            View
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">None</span>
                        )}
                      </td>
                      <td className="p-3">{submissionStatusBadge(sub.status)}</td>
                      <td className="p-3 text-right">
                        {isPending ? (
                          <div className="flex items-center justify-end gap-2">
                            <Button size="sm" variant="success" loading={isActioning} onClick={() => onApprove(sub)}>
                              <Check aria-hidden className="w-4 h-4" />
                              Approve
                            </Button>
                            <Button size="sm" variant="secondary" className="text-danger" disabled={isActioning} onClick={() => onReject(sub)}>
                              <X aria-hidden className="w-4 h-4" />
                              Reject
                            </Button>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {sub.reviewed_by ? `Reviewed by ${sub.reviewed_by}` : "Reviewed"}
                          </span>
                        )}
                      </td>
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

function SubmissionActions({
  sub,
  busy,
  onPreview,
  onApprove,
  onReject,
}: {
  sub: any;
  busy: boolean;
  onPreview: (url: string) => void;
  onApprove: (sub: any) => void;
  onReject: (sub: any) => void;
}) {
  const isPending = sub.status === "PENDING_APPROVAL";
  return (
    <div className="flex flex-wrap gap-2">
      {sub.receipt_url ? (
        <Button variant="secondary" onClick={() => onPreview(sub.receipt_url)}>
          <Eye aria-hidden className="w-4 h-4" />
          Receipt
        </Button>
      ) : (
        <span className="text-xs text-muted-foreground self-center">No receipt</span>
      )}
      {isPending ? (
        <>
          <Button variant="success" loading={busy} onClick={() => onApprove(sub)}>
            <Check aria-hidden className="w-4 h-4" />
            Approve
          </Button>
          <Button variant="secondary" className="text-danger" disabled={busy} onClick={() => onReject(sub)}>
            <X aria-hidden className="w-4 h-4" />
            Reject
          </Button>
        </>
      ) : (
        <span className="text-xs text-muted-foreground self-center">
          {sub.reviewed_by ? `Reviewed by ${sub.reviewed_by}` : "Reviewed"}
        </span>
      )}
    </div>
  );
}

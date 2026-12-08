"use client";

import React from "react";
import { Bus, CheckCheck, ChevronDown, Copy, CreditCard, Eye, MapPin, RefreshCw } from "lucide-react";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { Badge, Button, IconButton, cn } from "@/components/ui";
import { FeeStatusBadge, StudentAvatar, rupees } from "./shared";

export interface RowHandlers {
  actionLoadingId: string | null;
  reverifyingId: string | null;
  copiedId: string | null;
  onCopy: (text: string, key: string) => void;
  onInspect: (sub: any) => void;
  onApprove: (sub: any) => void;
  onReject: (sub: any) => void;
  onReverify: (sub: any) => void;
  onPreviewImage: (url: string) => void;
}

export interface StudentGroup {
  student: any;
  submissions: any[];
}

/** Submissions grouped by student account; each card expands to its transactions. */
export function FeeStudentGroups({
  groups,
  expandedIds,
  onToggle,
  handlers,
}: {
  groups: StudentGroup[];
  expandedIds: Set<string>;
  onToggle: (studentId: string) => void;
  handlers: RowHandlers;
}) {
  return (
    <ul className="space-y-3">
      {groups.map(({ student, submissions: studentSubs }) => {
        const isExpanded = expandedIds.has(student.id);
        const pendingSubs = studentSubs.filter((s) => s.status === "PENDING_APPROVAL");
        const totalDue = Number(student.total_fee_due) || 0;
        const totalPaid = Number(student.total_fee_paid) || 0;
        const isFullyCleared = totalDue > 0 && totalPaid >= totalDue;
        const panelId = `fee-group-${student.id}`;
        const meta = [student.department, student.semester ? `Sem ${student.semester}` : ""].filter(Boolean).join(" · ");

        return (
          <li key={student.id} className={cn("rounded-2xl border bg-card", isExpanded ? "border-primary" : "border-border")}>
            <button
              type="button"
              onClick={() => onToggle(student.id)}
              aria-expanded={isExpanded}
              aria-controls={panelId}
              data-tour="transport-admin-fee-item"
              className="w-full p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex items-center gap-3 min-w-0">
                <StudentAvatar url={student.photo_url} name={student.full_name} />
                <span className="min-w-0">
                  <span className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-foreground truncate">{student.full_name}</span>
                    {student.id_code && <Badge className="font-mono">{student.id_code}</Badge>}
                    {pendingSubs.length > 0 ? (
                      <Badge tone="amber">{pendingSubs.length} to review</Badge>
                    ) : isFullyCleared ? (
                      <Badge tone="green">Fee cleared</Badge>
                    ) : null}
                  </span>
                  <span className="flex items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground mt-1 flex-wrap">
                    <span>{meta || "Department not set"}</span>
                    {student.route_name && (
                      <span className="inline-flex items-center gap-1"><Bus aria-hidden className="w-3 h-3" />{student.route_name}</span>
                    )}
                    {student.stop_name && (
                      <span className="inline-flex items-center gap-1"><MapPin aria-hidden className="w-3 h-3" />{student.stop_name}</span>
                    )}
                  </span>
                </span>
              </span>
              <span className="flex items-center justify-between sm:justify-end gap-4 pt-2 sm:pt-0 border-t sm:border-t-0 border-border">
                <span className="text-left sm:text-right">
                  <span className="block text-xs text-muted-foreground">Paid of term fee</span>
                  <span className="block text-sm font-semibold tabular-nums">
                    <span className={isFullyCleared ? "text-success" : "text-foreground"}>{rupees(student.total_fee_paid)}</span>
                    <span className="text-muted-foreground"> / {student.total_fee_due ? rupees(student.total_fee_due) : "Not set"}</span>
                  </span>
                </span>
                <ChevronDown aria-hidden className={cn("w-5 h-5 text-muted-foreground transition-transform", isExpanded && "rotate-180")} />
              </span>
            </button>

            {isExpanded && (
              <div id={panelId} className="border-t border-border p-4 space-y-2">
                <p className="text-xs font-medium text-muted-foreground">Payments ({studentSubs.length})</p>
                <ul className="space-y-2">
                  {studentSubs.map((sub) => (
                    <li key={sub.id}>
                      <TransactionRowItem sub={sub} handlers={handlers} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Flat list of every submission, newest as returned by the API. */
export function FeeStream({ submissions, handlers }: { submissions: any[]; handlers: RowHandlers }) {
  return (
    <ul className="space-y-3">
      {submissions.map((sub) => (
        <li key={sub.id} className="p-4 rounded-2xl border border-border bg-card" data-tour="transport-admin-fee-item">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <StudentAvatar url={sub.photo_url} name={sub.full_name || sub.student_name} />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-foreground truncate">{sub.full_name || sub.student_name || "Name not set"}</span>
                  {sub.student_id_code && <Badge className="font-mono">{sub.student_id_code}</Badge>}
                  <span className="text-sm font-semibold tabular-nums text-foreground">{rupees(sub.amount)}</span>
                  <FeeStatusBadge sub={sub} />
                </div>
                <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                  <span>{sub.primary_route_name || "Route not set"}</span>
                  <span aria-hidden>·</span>
                  <span>{new Date(sub.created_at).toLocaleString()}</span>
                </div>
              </div>
            </div>
            <TransactionRowActions sub={sub} handlers={handlers} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function TransactionRowItem({ sub, handlers }: { sub: any; handlers: RowHandlers }) {
  const isPending = sub.status === "PENDING_APPROVAL";
  return (
    <div
      className={cn(
        "p-3 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 border",
        isPending ? "border-warning/40 bg-warning-soft/40" : "border-border bg-subtle/50"
      )}
    >
      <div className="flex items-center gap-3 min-w-0">
        {sub.receipt_url ? (
          <button
            type="button"
            onClick={() => handlers.onPreviewImage(sub.receipt_url)}
            aria-label="View receipt"
            className="w-12 h-12 rounded-lg overflow-hidden border border-border bg-subtle shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src={getSafePhotoUrl(sub.receipt_url)} alt="" className="w-full h-full object-cover" />
          </button>
        ) : (
          <div aria-hidden className="w-12 h-12 rounded-lg bg-subtle border border-border flex items-center justify-center text-muted-foreground shrink-0">
            <CreditCard className="w-5 h-5" />
          </div>
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold tabular-nums text-foreground">{rupees(sub.amount)}</span>
            <FeeStatusBadge sub={sub} />
          </div>
          <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1 flex-wrap min-w-0">
            {sub.transaction_id ? (
              <>
                <span>{sub.transaction_id.startsWith("pay_") ? "Razorpay ID" : "UTR"}</span>
                <span className="font-mono text-foreground truncate">{sub.transaction_id}</span>
                <IconButton
                  size="sm"
                  label="Copy payment reference"
                  icon={handlers.copiedId === `txn-${sub.id}` ? <CheckCheck className="w-4 h-4 text-success" /> : <Copy className="w-4 h-4" />}
                  onClick={() => handlers.onCopy(sub.transaction_id, `txn-${sub.id}`)}
                />
              </>
            ) : (
              <span>No payment reference</span>
            )}
            <span aria-hidden>·</span>
            <span>{new Date(sub.created_at).toLocaleString()}</span>
          </div>
        </div>
      </div>
      <TransactionRowActions sub={sub} handlers={handlers} />
    </div>
  );
}

function TransactionRowActions({ sub, handlers }: { sub: any; handlers: RowHandlers }) {
  const isPending = sub.status === "PENDING_APPROVAL";
  const isRazorpay = sub.transaction_id?.startsWith("pay_");
  const busy = handlers.actionLoadingId === sub.id;
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <Button size="sm" variant="secondary" className="h-11 sm:h-9" onClick={() => handlers.onInspect(sub)}>
        <Eye aria-hidden className="w-4 h-4" />
        Details
      </Button>
      {isRazorpay && (
        <IconButton
          label="Check again with Razorpay"
          variant="secondary"
          icon={<RefreshCw className={cn("w-4 h-4", handlers.reverifyingId === sub.id && "animate-spin")} />}
          disabled={handlers.reverifyingId === sub.id}
          onClick={() => handlers.onReverify(sub)}
        />
      )}
      {isPending && (
        <>
          <Button size="sm" variant="success" className="h-11 sm:h-9" loading={busy} onClick={() => handlers.onApprove(sub)} data-tour="transport-admin-fee-approve">
            Approve
          </Button>
          <Button size="sm" variant="secondary" className="h-11 sm:h-9 text-danger" disabled={busy} onClick={() => handlers.onReject(sub)} data-tour="transport-admin-fee-reject">
            Reject
          </Button>
        </>
      )}
    </div>
  );
}

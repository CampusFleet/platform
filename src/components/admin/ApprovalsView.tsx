"use client";
import React, { useState } from "react";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { Alert, Button, Card, EmptyState, Field, PageHeader, Sheet, Textarea, useToast } from "@/components/ui";
import type { PendingApproval } from "@/lib/admin/approvals";
import { useAutoTour } from "@/components/tour/TourProvider";
import { ADMIN_APPROVALS_TOUR_ID, adminApprovalsTourSteps } from "@/lib/tours/admin";

/** Super Admin approvals (/super-admin/approvals): students added to special shifts that travel between campuses. */
export function ApprovalsView({ initial }: { initial: { ready: boolean; items: PendingApproval[] } }) {
  const toast = useToast();
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<PendingApproval | null>(null);
  const [reason, setReason] = useState("");
  useAutoTour(ADMIN_APPROVALS_TOUR_ID, adminApprovalsTourSteps, data.items.length > 0 && !rejecting);

  const decide = async (item: PendingApproval, approve: boolean, why?: string) => {
    setBusy(item.id);
    try {
      const res = await fetch("/api/super-admin/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, approve, reason: why }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not save the decision.");
      setData({ ready: d.ready, items: d.items });
      toast(approve ? `${item.studentName} approved.` : `${item.studentName} rejected.`, { tone: "success" });
      setRejecting(null);
      setReason("");
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-4 py-2">
      <PageHeader title="Approvals" description="Students added to special shifts that travel between campuses. They can ride only after you approve." />
      {!data.ready && (
        <Alert tone="warning" title="Database update needed">
          Approvals need <code className="font-mono">20261218_special_allocation_approval.sql</code>.
        </Alert>
      )}
      {data.items.length === 0 ? (
        <Card>
          <EmptyState icon={<CheckCircle2 className="w-5 h-5" />} title="Nothing to approve">
            New requests appear here, and you get a notification.
          </EmptyState>
        </Card>
      ) : (
        <ul data-tour="admin-approval-card" className="space-y-2">
          {data.items.map((a) => (
            <li key={a.id}>
              <Card className="space-y-3">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-foreground truncate">{a.studentName}</h2>
                  <p className="text-sm text-muted-foreground flex flex-wrap items-center gap-1">
                    {a.studentCampus || "Campus not set"} <ArrowRight aria-hidden className="w-3.5 h-3.5" /> {a.shiftName}
                    {a.shiftCampus ? ` (${a.shiftCampus})` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Asked by {a.requestedBy || "Not set"}
                    {a.requestedAt ? ` · ${new Date(a.requestedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : ""}
                  </p>
                  {a.notes && <p className="text-sm text-foreground mt-1 break-words">{a.notes}</p>}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="secondary" disabled={busy === a.id} onClick={() => setRejecting(a)}>
                    Reject
                  </Button>
                  <Button loading={busy === a.id} onClick={() => decide(a, true)}>
                    Approve
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Sheet
        open={Boolean(rejecting)}
        onClose={() => setRejecting(null)}
        title={rejecting ? `Reject ${rejecting.studentName}` : ""}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setRejecting(null)}>Back</Button>
            <Button
              variant="danger"
              disabled={!reason.trim()}
              loading={Boolean(rejecting && busy === rejecting.id)}
              onClick={() => rejecting && decide(rejecting, false, reason.trim())}
            >
              Reject
            </Button>
          </div>
        }
      >
        <Field label="Reason (sent to the person who asked)">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3} />
        </Field>
      </Sheet>
    </div>
  );
}

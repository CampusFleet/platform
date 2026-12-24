"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, BusFront, Check, Clock, Send } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Field, PageHeader, Textarea, cn } from "@/components/ui";
import type { LeaveEarlyRequest, LeaveEarlyState } from "@/lib/students/leave-early";
import { guideHref } from "@/lib/guides/guide-href";

const STATUS: Record<LeaveEarlyRequest["status"], { label: string; tone: "amber" | "green" | "red" | "neutral" }> = {
  PENDING: { label: "Waiting for teacher", tone: "amber" },
  APPROVED: { label: "Approved", tone: "green" },
  REJECTED: { label: "Not approved", tone: "red" },
  WITHDRAWN: { label: "Withdrawn", tone: "neutral" },
};

export default function LeaveEarlyForm({ initial }: { initial: LeaveEarlyState }) {
  const [state, setState] = useState(initial);
  const [shiftId, setShiftId] = useState<string>(initial.options[0]?.shiftId ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"send" | string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const call = async (method: "POST" | "DELETE", body: object, tag: string) => {
    setBusy(tag);
    setError(null);
    try {
      const res = await fetch("/api/students/early-departure", {
        method,
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Something went wrong. Try again.");
      setState({ blocked: data.blocked, usualRide: data.usualRide, options: data.options, today: data.today });
      setShiftId(data.options?.[0]?.shiftId ?? "");
      if (method === "POST") setReason("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        back={
          <Link
            href="/portal"
            className="inline-flex items-center gap-1.5 h-11 -ml-2 px-2 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft aria-hidden className="w-4 h-4" /> My Commute
          </Link>
        }
        title="Leave early"
        description="Go home on an earlier bus today."
        info={{
          text: "Your class teacher gets your request. If they approve, you're booked on the earlier bus and your usual bus home is released.",
          href: guideHref("student"),
        }}
      />
      {state.usualRide && (
        <p className="text-sm text-muted-foreground flex items-center gap-1.5 min-w-0">
          <Clock aria-hidden className="w-4 h-4 shrink-0" />
          <span className="truncate">
            Your usual bus home: {state.usualRide.shiftName}, {state.usualRide.departs}
          </span>
        </p>
      )}

      {state.today.length > 0 && (
        <section className="space-y-2" aria-labelledby="leave-today">
          <h2 id="leave-today" className="text-base font-semibold text-foreground">
            Today
          </h2>
          {state.today.map((r) => (
            <Card key={r.id} className="space-y-2">
              <div className="flex items-start justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-foreground truncate">
                    {r.shiftName || "Earlier bus"}
                    {r.departs ? `, ${r.departs}` : ""}
                  </div>
                  {r.status === "APPROVED" && (
                    <div className="text-xs font-medium text-success mt-0.5 flex items-center gap-1">
                      <BusFront aria-hidden className="w-4 h-4 shrink-0" />
                      {r.busNumber != null ? `You're booked on Bus ${r.busNumber}.` : "You're booked on this bus."}
                    </div>
                  )}
                </div>
                <Badge tone={STATUS[r.status]?.tone ?? "neutral"} className="shrink-0">
                  {STATUS[r.status]?.label ?? r.status}
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground break-words">{r.reason}</p>
              {r.teacherRemarks && <p className="text-xs text-muted-foreground break-words">Teacher&apos;s note: {r.teacherRemarks}</p>}
              {r.status === "PENDING" && (
                <Button variant="ghost" className="text-danger -ml-2" loading={busy === r.id} onClick={() => call("DELETE", { requestId: r.id }, r.id)}>
                  Withdraw request
                </Button>
              )}
            </Card>
          ))}
        </section>
      )}

      {state.blocked ? (
        state.today.some((r) => r.status === "PENDING" || r.status === "APPROVED") ? null : (
          <Card>
            <EmptyState title="You can't ask to leave early right now">{state.blocked}</EmptyState>
          </Card>
        )
      ) : state.options.length === 0 ? (
        <Card>
          <EmptyState icon={<BusFront className="w-6 h-6" />} title="No earlier bus today">
            No bus on your route leaves earlier than your usual ride home for the rest of today. Contact the transport office if this is an emergency.
          </EmptyState>
        </Card>
      ) : (
        <Card className="space-y-4">
          <fieldset className="space-y-2 min-w-0">
            <legend className="text-xs font-medium text-foreground mb-1.5">Which bus?</legend>
            <div className="grid gap-2" role="radiogroup" aria-label="Earlier bus">
              {state.options.map((o) => {
                const on = shiftId === o.shiftId;
                return (
                  <button
                    key={o.shiftId}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setShiftId(o.shiftId)}
                    className={cn(
                      "w-full text-left min-h-[56px] p-3 rounded-xl border flex items-center justify-between gap-3 min-w-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      on ? "border-primary bg-brand-50 dark:bg-brand-950/40" : "border-border bg-card hover:bg-subtle"
                    )}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <span
                        aria-hidden
                        className={cn(
                          "w-5 h-5 shrink-0 rounded-full border-2 flex items-center justify-center",
                          on ? "border-primary bg-primary text-primary-foreground" : "border-input"
                        )}
                      >
                        {on && <Check className="w-3 h-3" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-foreground truncate">{o.shiftName}</span>
                        <span className="block text-xs text-muted-foreground truncate">
                          {o.buses.length === 1 ? `Bus ${o.buses[0]}` : `Bus ${o.buses.join(", ")}`}
                        </span>
                      </span>
                    </span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{o.departs}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>
          <Field label="Reason" hint="At least 5 characters.">
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={300}
              rows={3}
              autoComplete="off"
              placeholder="For example: doctor's appointment at 2 PM"
            />
          </Field>
          {error && <Alert tone="danger">{error}</Alert>}
          <Button
            block
            size="lg"
            loading={busy === "send"}
            disabled={!shiftId || reason.trim().length < 5}
            onClick={() => call("POST", { shiftId, reason: reason.trim() }, "send")}
          >
            <Send aria-hidden className="w-4 h-4" /> Send to my teacher
          </Button>
        </Card>
      )}
      {error && state.blocked && <Alert tone="danger">{error}</Alert>}
    </div>
  );
}

"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowRight, Calendar, CheckCircle2, Clock, XCircle } from "lucide-react";
import { Alert, Badge, Button, Card } from "@/components/ui";
import type { PublicRsvpInvite } from "@/lib/super-admin/inter-campus-rsvp";

function formatShortDate(d: string | null) {
  if (!d) return "";
  try {
    return new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  } catch {
    return d;
  }
}

function format12h(t: string | null) {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function formatCutoff(iso: string | null) {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }) + " IST";
  } catch {
    return iso;
  }
}

export function RsvpRespondClient({
  token,
  initialInvite,
}: {
  token: string;
  initialInvite: PublicRsvpInvite;
}) {
  const [status, setStatus] = useState(initialInvite.rsvpStatus);
  const [busy, setBusy] = useState<"ACCEPT" | "DECLINE" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const locked = initialInvite.cutoffPassed || initialInvite.tripCancelled || initialInvite.manifestLocked;
  const cutoffLabel = formatCutoff(initialInvite.cutoffAt);

  const submit = async (decision: "ACCEPT" | "DECLINE") => {
    setBusy(decision);
    setError(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/inter-campus/rsvp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, decision }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setError(json.error || "Could not save your response. Please try again.");
        return;
      }
      setStatus(json.status);
      setFeedback(
        decision === "ACCEPT"
          ? "Seat accepted! Conflicting regular daily rides are paused with zero charge. Final bus details will be sent at cutoff."
          : "Invitation declined. Your regular daily bus stays active."
      );
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="w-full max-w-md space-y-5 p-5 sm:p-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Badge tone={status === "ACCEPTED" ? "green" : status === "DECLINED" || status === "EXPIRED" ? "red" : "blue"}>
            {status === "ACCEPTED"
              ? "Accepted"
              : status === "DECLINED"
                ? "Declined"
                : status === "EXPIRED"
                  ? "Expired"
                  : "Waiting for reply"}
          </Badge>
          <span className="text-xs font-medium text-muted-foreground">
            {initialInvite.riderRole === "TEACHER" ? "Faculty seat" : "Student seat"}
          </span>
        </div>
        <h1 className="text-xl font-bold text-foreground break-words">{initialInvite.title}</h1>
        <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{initialInvite.originCampusName}</span>
          <ArrowRight aria-hidden className="w-3.5 h-3.5 shrink-0" />
          <span className="font-medium text-foreground">{initialInvite.destinationCampusName}</span>
        </p>
      </div>

      <dl className="space-y-2 rounded-xl bg-subtle p-3.5 text-sm">
        <div className="flex items-start justify-between gap-3">
          <dt className="text-muted-foreground flex items-center gap-1.5">
            <Calendar aria-hidden className="w-4 h-4 shrink-0" /> Outbound
          </dt>
          <dd className="font-semibold text-foreground text-right tabular-nums">
            {formatShortDate(initialInvite.tripDate)} · {format12h(initialInvite.departureTime)}
          </dd>
        </div>
        {initialInvite.returnDate && (
          <div className="flex items-start justify-between gap-3 pt-2 border-t border-border">
            <dt className="text-muted-foreground">Return</dt>
            <dd className="font-semibold text-foreground text-right tabular-nums">
              {formatShortDate(initialInvite.returnDate)}
              {initialInvite.returnDepartureTime ? ` · ${format12h(initialInvite.returnDepartureTime)}` : ""}
            </dd>
          </div>
        )}
        {cutoffLabel && (
          <div className="flex items-start justify-between gap-3 pt-2 border-t border-border">
            <dt className="text-muted-foreground flex items-center gap-1.5">
              <Clock aria-hidden className="w-4 h-4 shrink-0" /> Respond by
            </dt>
            <dd className="font-semibold text-warning text-right">{cutoffLabel}</dd>
          </div>
        )}
      </dl>

      {feedback && (
        <Alert tone={status === "ACCEPTED" ? "success" : "info"}>
          {feedback}
        </Alert>
      )}
      {error && <Alert tone="danger">{error}</Alert>}

      {initialInvite.tripCancelled ? (
        <Alert tone="danger" title="Trip cancelled">
          This inter-campus shuttle is no longer running.
        </Alert>
      ) : locked ? (
        <Alert tone="warning" title="Cutoff passed">
          Responses are now closed for this shuttle. Your regular daily bus stays unchanged unless you already accepted.
        </Alert>
      ) : (
        <div className="space-y-2.5">
          <p className="text-xs text-muted-foreground">
            Your regular daily bus stays active unless you accept. You can change your reply anytime before the cutoff.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Button
              type="button"
              onClick={() => submit("ACCEPT")}
              loading={busy === "ACCEPT"}
              disabled={busy !== null || status === "ACCEPTED"}
              className="w-full h-12"
            >
              <CheckCircle2 aria-hidden className="w-4 h-4" />
              {status === "ACCEPTED" ? "Seat accepted" : "Accept seat"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => submit("DECLINE")}
              loading={busy === "DECLINE"}
              disabled={busy !== null || status === "DECLINED"}
              className="w-full h-12"
            >
              <XCircle aria-hidden className="w-4 h-4" />
              {status === "DECLINED" ? "Declined" : "Decline"}
            </Button>
          </div>
        </div>
      )}

      <div className="pt-2 border-t border-border text-center">
        <Link
          href={initialInvite.riderRole === "TEACHER" ? "/teacher/commute" : "/portal"}
          className="text-sm font-semibold text-primary hover:underline"
        >
          Open My Commute in CampusFleet
        </Link>
      </div>
    </Card>
  );
}

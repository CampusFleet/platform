"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, Clock, Sparkles, XCircle } from "lucide-react";
import { Alert, Badge, Button, Card } from "@/components/ui";
import type { PublicRsvpInvite } from "@/lib/super-admin/inter-campus-rsvp";

function fmtDate(d: string | null) {
  if (!d) return "";
  try {
    return new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
  } catch {
    return d;
  }
}

function fmt12h(t: string | null) {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function fmtCutoff(iso: string | null) {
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

/**
 * In-app RSVP banner for students (/portal) and teachers (/teacher/commute).
 * Session-authenticated via /api/inter-campus/rsvp/mine — never exposes trip_id or trip_code.
 */
export default function InterCampusInvitePrompt({ onResponded }: { onResponded?: () => void }) {
  const [invites, setInvites] = useState<PublicRsvpInvite[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "info" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/inter-campus/rsvp/mine", { cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      if (json?.success && Array.isArray(json.invites)) {
        setInvites(json.invites);
      }
    } catch {
      /* ignore transient offline error */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const respond = async (groupRef: string, decision: "ACCEPT" | "DECLINE") => {
    setBusyKey(`${groupRef}:${decision}`);
    setNotice(null);
    try {
      const res = await fetch("/api/inter-campus/rsvp/mine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupRef, decision }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        setNotice({ tone: "danger", text: json.error || "Could not update your response." });
        return;
      }
      setNotice({
        tone: decision === "ACCEPT" ? "success" : "info",
        text:
          decision === "ACCEPT"
            ? "Seat accepted! Conflicting regular daily rides are paused with zero charge."
            : "Invitation declined. Your regular daily bus remains active.",
      });
      await load();
      onResponded?.();
    } catch {
      setNotice({ tone: "danger", text: "Network error. Please try again." });
    } finally {
      setBusyKey(null);
    }
  };

  if (invites.length === 0 && !notice) return null;

  return (
    <div className="space-y-2.5">
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {invites.map((inv) => {
        const ref = inv.groupRef || "";
        const cutoff = fmtCutoff(inv.cutoffAt);
        return (
          <Card key={ref} className="space-y-3 border-primary/40 bg-brand-50/40 dark:bg-brand-950/30">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-primary flex items-center gap-1.5">
                  <Sparkles aria-hidden className="w-3.5 h-3.5" />
                  {inv.rsvpStatus === "INVITED" ? "Inter-campus trip invitation" : "Inter-campus trip response"}
                </p>
                <h3 className="text-base font-bold text-foreground break-words">{inv.title}</h3>
                <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-1">
                  <span>{inv.originCampusName}</span>
                  <ArrowRight aria-hidden className="w-3 h-3" />
                  <span>{inv.destinationCampusName}</span>
                  <span>· {fmtDate(inv.tripDate)} at {fmt12h(inv.departureTime)}</span>
                  {inv.returnDate && (
                    <span>
                      (return {fmtDate(inv.returnDate)}
                      {inv.returnDepartureTime ? ` at ${fmt12h(inv.returnDepartureTime)}` : ""})
                    </span>
                  )}
                </p>
              </div>
              <Badge tone={inv.rsvpStatus === "ACCEPTED" ? "green" : inv.rsvpStatus === "DECLINED" ? "red" : "blue"}>
                {inv.rsvpStatus === "ACCEPTED" ? "Accepted" : inv.rsvpStatus === "DECLINED" ? "Declined" : "Pending reply"}
              </Badge>
            </div>

            {cutoff && (
              <p className="text-xs font-medium text-warning flex items-center gap-1.5">
                <Clock aria-hidden className="w-3.5 h-3.5 shrink-0" />
                Respond by {cutoff}. Your regular daily bus stays unchanged unless you accept.
              </p>
            )}

            <div className="grid grid-cols-2 gap-2">
              <Button
                size="sm"
                onClick={() => respond(ref, "ACCEPT")}
                loading={busyKey === `${ref}:ACCEPT`}
                disabled={busyKey !== null || inv.rsvpStatus === "ACCEPTED"}
                className="h-11"
              >
                <CheckCircle2 aria-hidden className="w-4 h-4" />
                {inv.rsvpStatus === "ACCEPTED" ? "Accepted" : "Accept seat"}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => respond(ref, "DECLINE")}
                loading={busyKey === `${ref}:DECLINE`}
                disabled={busyKey !== null || inv.rsvpStatus === "DECLINED"}
                className="h-11"
              >
                <XCircle aria-hidden className="w-4 h-4" />
                {inv.rsvpStatus === "DECLINED" ? "Declined" : "Decline"}
              </Button>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

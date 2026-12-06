"use client";

import React, { useEffect, useState } from "react";
import { BusFront, Clock } from "lucide-react";
import { Alert, Button, Sheet } from "@/components/ui";

type Pending = { busNumber: number | null; shiftName: string | null; departureTime: string | null; confirmBy: string | null };

const fmt = (t: string | null) => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

/**
 * Shown on My Commute when the student missed the morning bus but still has a seat on the bus home.
 * The seat is released at the final boarding chart unless the student keeps it here.
 */
export default function OutgoingSeatPrompt() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [ok, setOk] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/students/outgoing-seat", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => !cancelled && setPending(d?.pending ?? null))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const answer = async (confirm: boolean) => {
    setBusy(true);
    try {
      const res = await fetch("/api/students/outgoing-seat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm }),
      });
      const data = await res.json();
      setOk(Boolean(data.success));
      setMessage(data.success ? (confirm ? "Your seat home is kept." : "Seat released. Thanks for letting us know.") : data.error);
      setPending(null);
    } catch {
      setOk(false);
      setMessage("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (message) {
    return <Alert tone={ok ? "success" : "danger"}>{message}</Alert>;
  }

  return (
    <Sheet
      open={Boolean(pending)}
      onClose={() => setPending(null)}
      title="Need the bus home today?"
      footer={
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => answer(false)}>
            Not today
          </Button>
          <Button loading={busy} onClick={() => answer(true)}>
            Keep my seat
          </Button>
        </div>
      }
    >
      {pending && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">You weren&apos;t on the morning bus.</p>
          <div className="flex items-center gap-3 rounded-xl bg-subtle p-3 min-w-0">
            <div aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-primary text-primary-foreground flex items-center justify-center">
              <BusFront className="w-5 h-5" />
            </div>
            <div className="min-w-0 text-sm">
              <div className="font-semibold text-foreground truncate">
                {pending.busNumber ? `Bus ${pending.busNumber}` : "Your bus"}
                {pending.shiftName ? ` · ${pending.shiftName}` : ""}
              </div>
              {pending.departureTime && <div className="text-muted-foreground">Leaves at {fmt(pending.departureTime)}</div>}
            </div>
          </div>
          {pending.confirmBy && (
            <p className="flex items-start gap-1.5 text-xs font-medium text-warning">
              <Clock aria-hidden className="w-4 h-4 shrink-0" />
              Confirm by {fmt(pending.confirmBy)} or the seat goes to someone else.
            </p>
          )}
        </div>
      )}
    </Sheet>
  );
}

"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, IdCard, X } from "lucide-react";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { Button, useConfirm, useToast } from "@/components/ui";

/**
 * "Card already used on this trip" warnings (docs/STUDENT_TRUST.md, Screens). Shown at the top of the conductor
 * manifest; polls `GET /api/conductor/rfid-warnings` every 5 s while mounted and the tab is visible.
 */

export type RfidWarningItem = {
  flagId: string;
  studentId: string;
  fullName: string | null;
  studentIdCode: string | null;
  photoUrl: string | null;
  seatNumber: string | null;
  firstTapAt: string | null;
  tapAt: string;
  count: number;
};

export type WarningAnswer = "match" | "mismatch";

const POLL_MS = 5000;

/** "7:42" in IST (the reader and bookings use IST). */
export function tapClock(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms + 5.5 * 3600_000);
  const h = d.getUTCHours() % 12 || 12;
  return `${h}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** "First tap 7:42 · Again 7:44" (or "Again 7:44" without a first tap time). */
export function tapLine(w: Pick<RfidWarningItem, "firstTapAt" | "tapAt">): string {
  const first = tapClock(w.firstTapAt);
  const again = tapClock(w.tapAt);
  return [first && `First tap ${first}`, again && `Again ${again}`].filter(Boolean).join(" · ");
}

export async function fetchRfidWarnings(busId: number): Promise<RfidWarningItem[] | null> {
  try {
    const res = await fetch(`/api/conductor/rfid-warnings?busId=${encodeURIComponent(String(busId))}`, { cache: "no-store" });
    if (!res.ok) return null;
    const d = await res.json();
    return Array.isArray(d?.warnings) ? (d.warnings as RfidWarningItem[]) : null;
  } catch {
    return null;
  }
}

export async function sendRfidAnswer(flagId: string, result: WarningAnswer): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/conductor/rfid-warnings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flagId, result }),
    });
    const d = await res.json().catch(() => ({}));
    return res.ok && d?.ok ? { ok: true } : { ok: false, error: typeof d?.error === "string" ? d.error : undefined };
  } catch {
    return { ok: false };
  }
}

export function RfidWarningsView({
  warnings,
  busyId,
  onAnswer,
}: {
  warnings: RfidWarningItem[];
  busyId?: string | null;
  onAnswer: (w: RfidWarningItem, result: WarningAnswer) => void;
}) {
  if (!warnings.length) return null;
  return (
    <section aria-label="Card warnings" className="space-y-2">
      {warnings.map((w) => {
        const photo = getSafePhotoUrl(w.photoUrl);
        const name = w.fullName || "Name not set";
        const busy = busyId === w.flagId;
        return (
          <div key={w.flagId} role="alert" className="rounded-2xl border border-warning/30 bg-warning-soft p-3">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-warning">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 truncate">Card already used on this trip</span>
            </p>
            <div className="mt-2 flex items-center gap-3">
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photo} alt={`Photo of ${name}`} className="h-16 w-16 shrink-0 rounded-xl border border-border object-cover bg-card" />
              ) : (
                <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-xl border border-border bg-card text-center text-xs font-medium text-muted-foreground">
                  <IdCard className="h-5 w-5" aria-hidden />
                  Check ID
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-semibold text-foreground">{name}</p>
                <p className="truncate text-sm text-muted-foreground">
                  {w.studentIdCode || "Student ID not set"} · {w.seatNumber ? `Seat ${w.seatNumber}` : "Seat not given"}
                </p>
                <p className="truncate text-sm text-muted-foreground">
                  {tapLine(w)}
                  {w.count > 1 ? ` · ${w.count} taps` : ""}
                </p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
              <Button variant="success" size="md" block disabled={busy} onClick={() => onAnswer(w, "match")}>
                <Check className="h-4 w-4" aria-hidden />
                ID card matches
              </Button>
              <Button variant="danger" size="md" block disabled={busy} onClick={() => onAnswer(w, "mismatch")}>
                <X className="h-4 w-4" aria-hidden />
                Doesn&apos;t match
              </Button>
            </div>
          </div>
        );
      })}
    </section>
  );
}

export function RfidWarnings({ busId }: { busId: number }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [warnings, setWarnings] = useState<RfidWarningItem[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const answered = useRef(new Set<string>());

  const load = useCallback(async () => {
    if (typeof document !== "undefined" && document.hidden) return;
    const list = await fetchRfidWarnings(busId);
    if (list) setWarnings(list.filter((w) => !answered.current.has(w.flagId)));
  }, [busId]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    const onVisible = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const onAnswer = useCallback(
    async (w: RfidWarningItem, result: WarningAnswer) => {
      const name = w.fullName || "this student";
      if (result === "mismatch") {
        const ok = await confirm({
          title: "ID card doesn't match?",
          message: `This is recorded on ${name}'s record for the transport manager. Only choose this if the person is not the card holder.`,
          confirmLabel: "Doesn't match",
          destructive: true,
        });
        if (!ok) return;
      }
      setBusyId(w.flagId);
      const r = await sendRfidAnswer(w.flagId, result);
      setBusyId(null);
      if (!r.ok) {
        toast(r.error || "Could not save. Try again.", { tone: "error" });
        return;
      }
      answered.current.add(w.flagId);
      setWarnings((list) => list.filter((x) => x.flagId !== w.flagId));
      toast(result === "match" ? `Checked: ${name}'s ID card matches.` : "Recorded: ID card doesn't match. The transport manager can see it.", {
        tone: result === "match" ? "success" : "info",
      });
    },
    [confirm, toast]
  );

  return <RfidWarningsView warnings={warnings} busyId={busyId} onAnswer={onAnswer} />;
}

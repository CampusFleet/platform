"use client";

import React from "react";
import { CheckCircle2 } from "lucide-react";
import type { Booking, Student } from "@/lib/types";
import { cn } from "@/components/ui";

/** Students not checked in yet; tapping one runs the same check as scanning their pass. */
export function QRBoardingQueue({
  pendingBookings,
  students,
  fullScreenMode,
  onPick,
}: {
  pendingBookings: Booking[];
  students: Student[];
  fullScreenMode: boolean;
  onPick: (b: Booking) => void;
}) {
  return (
    <section
      aria-labelledby="qr-queue-title"
      data-tour="conductor-scan-queue"
      className={cn(
        "space-y-2",
        fullScreenMode
          ? "relative z-30 p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] bg-card text-foreground border-t border-border shrink-0 w-full"
          : "pt-3 border-t border-border"
      )}
    >
      <div className={cn("flex items-center justify-between gap-2", fullScreenMode && "max-w-xl mx-auto")}>
        <h2 id="qr-queue-title" className="text-sm font-semibold">
          Not checked in <span className="tabular-nums text-muted-foreground">({pendingBookings.length})</span>
        </h2>
        <span className="text-xs text-muted-foreground">Tap to check without a scan</span>
      </div>

      {pendingBookings.length === 0 ? (
        <p className={cn("p-3 text-sm text-center text-success bg-success-soft rounded-xl flex items-center justify-center gap-1.5", fullScreenMode && "max-w-xl mx-auto")}>
          <CheckCircle2 aria-hidden className="w-4 h-4" /> Everyone on this bus is checked in.
        </p>
      ) : (
        <ul className={cn("grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto", fullScreenMode && "max-w-xl mx-auto")}>
          {pendingBookings.slice(0, 6).map((b) => {
            const s = students.find((stud) => stud.id === b.studentId || stud.userId === b.studentId);
            const queueSeatCode = b.seatNumber || (b.waitlistPosition ? `WL-${b.waitlistPosition}` : "");
            return (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => onPick(b)}
                  className="w-full min-h-12 px-3 py-2 rounded-xl border border-border bg-card hover:bg-subtle text-left flex items-center justify-between gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold truncate">{s?.fullName || "Name not set"}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">{queueSeatCode ? `Seat ${queueSeatCode}` : "No seat yet"}</span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold text-primary">Check</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

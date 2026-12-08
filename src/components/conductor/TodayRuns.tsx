"use client";

import React from "react";
import { cn } from "@/components/ui";

/**
 * Read-only strip of the crew member's runs today. The current run is chosen automatically
 * (running → next not ended → last) and moves on when a run ends; crew cannot switch runs.
 */
export function TodayRuns({
  trips,
  currentId,
  tour,
}: {
  trips: { id: string; status: string; shift?: { name?: string | null; startTime?: string | null } | null }[];
  currentId: string | null | undefined;
  /** data-tour anchor for coach-mark tours. */
  tour?: string;
}) {
  if (trips.length < 2) return null;
  return (
    <ol className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-xs" aria-label="Today's runs" data-tour={tour}>
      {trips.map((t) => {
        const now = t.id === currentId;
        const done = t.status === "COMPLETED";
        return (
          <li
            key={t.id}
            aria-current={now ? "step" : undefined}
            className={cn(
              "shrink-0 px-3 py-1.5 rounded-xl font-medium border",
              now ? "bg-primary text-primary-foreground border-primary" : done ? "bg-subtle text-muted-foreground border-border line-through" : "bg-card text-foreground border-border"
            )}
          >
            {t.shift?.startTime ? <span className="tabular-nums">{t.shift.startTime.slice(0, 5)}</span> : null} {t.shift?.name || "Run"}
            {now ? " · now" : done ? " · done" : ""}
          </li>
        );
      })}
    </ol>
  );
}

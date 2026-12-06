"use client";

import React from "react";
import { ScanFace } from "lucide-react";
import type { BusGateType } from "@/lib/types";
import { Badge, EmptyState, cn } from "@/components/ui";

export interface GateStreamEvent {
  id: string;
  gateType: BusGateType;
  outcome?: string;
  studentName?: string;
  studentIdCode?: string;
  isAuthorized: boolean;
  confidence?: number;
  stopName?: string;
  timestamp: string;
}

function eventLabel(outcome?: string) {
  return outcome === "PRESENCE"
    ? "On board"
    : outcome === "ALIGHTED"
    ? "Got off"
    : outcome === "ROAMING"
    ? "Stepped out"
    : "Got on";
}

/** Latest cabin-camera decisions on this phone, newest first. Status is a word + colour. */
export function GateEventFeed({ events, busNumber }: { events: GateStreamEvent[]; busNumber?: string }) {
  return (
    <section className="rounded-2xl border border-border bg-subtle p-3 sm:p-4 min-w-0" aria-labelledby="gate-feed-title">
      <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-border">
        <h3 id="gate-feed-title" className="text-sm font-semibold text-foreground">Recent scans</h3>
        {busNumber && <span className="text-xs text-muted-foreground">Bus {busNumber}</span>}
      </div>

      {events.length === 0 ? (
        <EmptyState className="py-6" icon={<ScanFace className="w-6 h-6" />} title="No scans yet">
          Start the camera. Faces are scanned when someone stands in front of it.
        </EmptyState>
      ) : (
        <ul className="space-y-2 max-h-72 overflow-y-auto" aria-live="polite">
          {events.map((evt) => (
            <li
              key={evt.id}
              className={cn(
                "p-2.5 rounded-xl border flex items-center justify-between gap-2 min-w-0",
                evt.isAuthorized ? "bg-card border-border" : "bg-danger-soft border-danger/30"
              )}
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground truncate">{evt.studentName}</p>
                <p className="text-xs text-muted-foreground truncate">
                  {eventLabel(evt.outcome)}
                  {evt.stopName ? ` · ${evt.stopName}` : ""}
                </p>
              </div>
              <div className="text-right shrink-0 space-y-1">
                <span className="block text-xs tabular-nums text-muted-foreground">{evt.timestamp}</span>
                {evt.confidence ? (
                  <Badge tone="green">{evt.confidence}% match</Badge>
                ) : (
                  <Badge tone="red">Alert</Badge>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

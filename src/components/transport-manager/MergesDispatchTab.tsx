"use client";

import React from "react";
import { BusFront } from "lucide-react";
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, cn } from "@/components/ui";
import type { DispatchBus, DispatchConfig } from "./merges-types";
import { guideHref } from "@/lib/guides/guide-href";

const DISPATCH_STATUS: Record<DispatchBus["dispatchStatus"], { label: string; tone: "green" | "blue" | "neutral" }> = {
  READY_TO_DISPATCH: { label: "Ready to leave", tone: "green" },
  DISPATCHED: { label: "Left", tone: "blue" },
  BOARDING: { label: "Boarding", tone: "neutral" },
};

/** Progressive dispatch: buses leave the campus bay as they fill up, instead of all at once. */
export function MergesDispatchTab({
  config,
  onConfigChange,
  onSave,
  queue,
}: {
  config: DispatchConfig;
  onConfigChange: (c: DispatchConfig) => void;
  onSave: () => void;
  queue: DispatchBus[];
}) {
  return (
    <Card className="space-y-5">
      <CardHeader
        title="Progressive dispatch"
        subtitle="Buses leave one by one when full enough."
        info={{ text: "Each bus leaves when it reaches the target occupancy, so the campus bay does not jam.", href: guideHref("transport_manager") }}
      />
      <div className="grid grid-cols-1 sm:grid-cols-[10rem_10rem_auto] gap-3 sm:items-end p-3 rounded-xl bg-subtle">
        <Field label="Leave when full (%)">
          <Input
            type="number"
            inputMode="numeric"
            min="50"
            max="100"
            value={config.min_occupancy_percent}
            onChange={(e) => onConfigChange({ ...config, min_occupancy_percent: Number(e.target.value) })}
          />
        </Field>
        <Field label="Longest wait (min)">
          <Input
            type="number"
            inputMode="numeric"
            min="5"
            max="60"
            value={config.max_wait_minutes}
            onChange={(e) => onConfigChange({ ...config, max_wait_minutes: Number(e.target.value) })}
          />
        </Field>
        <Button onClick={onSave}>Save rule</Button>
      </div>

      {queue.length === 0 ? (
        <EmptyState icon={<BusFront className="w-5 h-5" />} title="No buses waiting to leave">
          Buses appear here while they board at campus.
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {queue.map((bus) => {
            const status = DISPATCH_STATUS[bus.dispatchStatus] ?? { label: bus.dispatchStatus, tone: "neutral" as const };
            const full = bus.occupancyPercent >= config.min_occupancy_percent;
            return (
              <li
                key={bus.id}
                className={cn(
                  "p-4 rounded-xl border min-w-0",
                  bus.isReadyToDispatch ? "bg-success-soft border-success/40" : "bg-card border-border",
                  bus.status === "DISPATCHED" && "opacity-70"
                )}
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground flex items-center gap-2 min-w-0">
                      <BusFront aria-hidden className="w-4 h-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{bus.busNumber}</span>
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5 truncate">{bus.routeName}</p>
                  </div>
                  <Badge tone={status.tone} dot={bus.dispatchStatus === "READY_TO_DISPATCH"}>
                    {status.label}
                  </Badge>
                </div>
                <div className="mt-3 space-y-1.5">
                  <div className="flex justify-between gap-2 text-xs">
                    <span className="text-muted-foreground tabular-nums">
                      {bus.occupancy}/{bus.capacity} seats
                    </span>
                    <span className={cn("font-semibold tabular-nums", full ? "text-success" : "text-foreground")}>
                      {bus.occupancyPercent}%{full ? " · full enough" : ""}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`Bus ${bus.busNumber} occupancy`}
                    aria-valuenow={Math.min(100, bus.occupancyPercent)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="w-full bg-subtle h-2 rounded-full overflow-hidden border border-border"
                  >
                    <div
                      className={cn("h-full rounded-full transition-[width] duration-200", full ? "bg-success" : "bg-primary")}
                      style={{ width: `${Math.min(100, bus.occupancyPercent)}%` }}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

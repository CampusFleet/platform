"use client";

import React from "react";
import { AlertTriangle, ArrowDown, ArrowUp, GitMerge, HelpCircle, Pencil, Trash2, X } from "lucide-react";
import type { StudioRestZoneAnchor, StudioStop } from "@/lib/maps/TransitStudioMapController";
import type { Campus, Route } from "@/lib/types";
import type { BacktrackWarning } from "@/lib/maps/corridor-stops";
import { Badge, Button, cn, Field, IconButton, Input } from "@/components/ui";
import { zoneInfo } from "./transitStudioUi";

export interface TransitStudioPipelineProps {
  open: boolean;
  /** Distance from the top of the studio, so the drawer sits under the (wrapping) toolbar. */
  top: number;
  onClose: () => void;
  campus: Campus;
  direction: Route["direction"];
  name: string;
  onNameChange: (v: string) => void;
  code: string;
  onCodeChange: (v: string) => void;
  routeMetrics: { distanceKm: number | null; durationMins: number | null };
  studioStops: StudioStop[];
  backtrackWarnings: BacktrackWarning[];
  onFixStopOrder: () => void;
  inspectedStopId?: string;
  onInspectStop: (stop: StudioStop) => void;
  onMoveUp: (index: number) => void;
  onMoveDown: (index: number) => void;
  onDeleteStop: (id: string) => void;
  selectedRestZone: StudioRestZoneAnchor | null;
  isDepotInspected: boolean;
  onInspectDepot: () => void;
  onManageDepots: () => void;
}

/** Left drawer: ordered revenue stops + separate optional overnight depot deadhead. */
export function TransitStudioPipeline(p: TransitStudioPipelineProps) {
  const isToHome = p.direction === "CAMPUS_TO_HOME";
  const metricsText = [
    p.routeMetrics.distanceKm != null ? `${p.routeMetrics.distanceKm} km` : "— km",
    p.routeMetrics.durationMins != null ? `about ${p.routeMetrics.durationMins} min` : "time pending",
    `${p.studioStops.length} stops`,
  ].join(" · ");

  const campusRow = (
    <li className="p-3 rounded-xl border border-success/30 bg-success-soft flex items-center gap-3 min-w-0">
      <span aria-hidden className="w-7 h-7 shrink-0 rounded-full bg-success text-white dark:text-black flex items-center justify-center text-xs font-bold">
        C
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-success">{isToHome ? "Start: campus" : "End: campus terminal"}</p>
        <p className="text-sm font-semibold text-foreground truncate">{p.campus.name}</p>
      </div>
      <span className="text-xs font-medium text-muted-foreground tabular-nums shrink-0">
        {isToHome ? "0.0 km" : p.routeMetrics.distanceKm != null ? `${p.routeMetrics.distanceKm} km` : "—"}
      </span>
    </li>
  );

  const depotRow = (
    <li className="pt-2 border-t border-dashed border-border">
      {p.selectedRestZone ? (
        <button
          type="button"
          onClick={p.onInspectDepot}
          className={cn(
            "w-full p-3 rounded-xl border border-dashed flex items-center gap-3 min-w-0 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            p.isDepotInspected
              ? "border-primary ring-1 ring-primary bg-brand-100 dark:bg-brand-900"
              : "border-brand-300 dark:border-brand-700 bg-brand-50/70 dark:bg-brand-950/70 hover:border-brand-400"
          )}
        >
          <span aria-hidden className="w-7 h-7 shrink-0 rounded-full bg-primary/85 text-primary-foreground flex items-center justify-center text-xs font-bold">
            D
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-medium text-brand-700 dark:text-brand-300">
              Overnight depot · deadhead only
            </span>
            <span className="block text-sm font-semibold text-foreground truncate">{p.selectedRestZone.name}</span>
          </span>
          <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground shrink-0">
            <Pencil aria-hidden className="w-3.5 h-3.5" />
            <span className="sr-only">Edit depot</span>
          </span>
        </button>
      ) : (
        <div className="p-3 rounded-xl border border-dashed border-border bg-subtle flex items-center justify-between gap-2 min-w-0">
          <p className="text-xs text-muted-foreground min-w-0">No depot assigned to this route.</p>
          <Button variant="secondary" onClick={p.onManageDepots}>Assign</Button>
        </div>
      )}
    </li>
  );

  return (
    <aside
      aria-label="Corridor stops"
      style={{ top: p.top }}
      className={cn(
        "absolute bottom-3 left-3 z-20 w-96 max-w-[calc(100%-1.5rem)] rounded-2xl bg-card border border-border shadow-sm flex flex-col overflow-hidden transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none",
        p.open ? "translate-x-0 opacity-100" : "-translate-x-[calc(100%+24px)] opacity-0 pointer-events-none invisible"
      )}
    >
      <div className="p-3 border-b border-border flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground truncate">Stops</h2>
          <p className="text-xs text-muted-foreground tabular-nums">{metricsText}</p>
        </div>
        <IconButton label="Hide stops" icon={<X className="w-5 h-5" />} onClick={p.onClose} />
      </div>

      <div className="p-3 bg-subtle border-b border-border grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
        <Field label="Corridor name">
          <Input type="text" autoComplete="off" value={p.name} onChange={(e) => p.onNameChange(e.target.value)} />
        </Field>
        <Field label="Route code">
          <Input type="text" autoComplete="off" value={p.code} onChange={(e) => p.onCodeChange(e.target.value)} />
        </Field>
      </div>

      {p.backtrackWarnings.length > 0 && (
        <div className="p-3 border-b border-warning/40 bg-warning-soft flex items-start gap-2">
          <AlertTriangle aria-hidden className="w-4 h-4 text-warning shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0 space-y-1.5">
            <p className="text-xs font-medium text-foreground">
              Stop order backtracks by ~{p.backtrackWarnings[0].jumpKm} km ({p.backtrackWarnings[0].prevStopName} → {p.backtrackWarnings[0].stopName}).
            </p>
            <Button variant="secondary" onClick={p.onFixStopOrder}>Fix order</Button>
          </div>
        </div>
      )}

      <ol className="flex-1 overflow-y-auto p-3 space-y-2">
        {isToHome && campusRow}

        {p.studioStops.map((stop, idx) => {
          const selected = p.inspectedStopId === stop.id;
          const zone = zoneInfo(stop.zoneCode);
          return (
            <li
              key={stop.id}
              className={cn(
                "p-2 rounded-xl border flex items-center gap-2 min-w-0 transition-colors",
                selected ? "border-primary ring-1 ring-primary bg-brand-50 dark:bg-brand-950" : "border-border bg-card hover:bg-subtle"
              )}
            >
              <button
                type="button"
                onClick={() => p.onInspectStop(stop)}
                aria-current={selected || undefined}
                className="flex-1 min-w-0 min-h-11 flex items-center gap-3 text-left rounded-lg px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span aria-hidden className="w-7 h-7 shrink-0 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-bold tabular-nums">
                  {idx + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="sr-only">Stop {idx + 1}: </span>
                  <span className="block text-sm font-semibold text-foreground truncate">{stop.name}</span>
                  <span className="block text-xs text-muted-foreground truncate">{stop.landmark || "No landmark"}</span>
                  <span className="mt-1 flex flex-wrap gap-1">
                    <Badge tone={zone.tone}>{zone.label}</Badge>
                    {stop.isBusMergeStop && (
                      <Badge tone="brand">
                        <GitMerge aria-hidden className="w-3 h-3" /> Merge stop
                      </Badge>
                    )}
                  </span>
                </span>
              </button>
              <div className="flex flex-col sm:flex-row items-center gap-0.5 shrink-0">
                <IconButton label={`Move ${stop.name} earlier`} icon={<ArrowUp className="w-4 h-4" />} disabled={idx === 0} onClick={() => p.onMoveUp(idx)} />
                <IconButton
                  label={`Move ${stop.name} later`}
                  icon={<ArrowDown className="w-4 h-4" />}
                  disabled={idx === p.studioStops.length - 1}
                  onClick={() => p.onMoveDown(idx)}
                />
                <IconButton label={`Remove ${stop.name}`} icon={<Trash2 className="w-4 h-4" />} className="text-danger" onClick={() => p.onDeleteStop(stop.id)} />
              </div>
            </li>
          );
        })}

        {!isToHome && campusRow}

        {depotRow}
      </ol>

      <div className="p-3 border-t border-border bg-subtle text-xs text-muted-foreground flex items-start gap-2">
        <HelpCircle aria-hidden className="w-4 h-4 text-primary shrink-0" />
        <span>Turn on “Move pins” to drag stops or the depot. Depot deadhead is shown dashed and excluded from route km.</span>
      </div>
    </aside>
  );
}

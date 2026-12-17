"use client";

import React from "react";
import { Check, Crosshair, GitMerge, Trash2, X } from "lucide-react";
import type { StudioRestZoneAnchor, StudioStop } from "@/lib/maps/TransitStudioMapController";
import { Button, cn, Field, IconButton, Input, Switch } from "@/components/ui";
import { FLOATING_PANEL, STUDIO_ZONES } from "./transitStudioUi";

type Center = { lat: number; lng: number } | undefined | null;

/** Details of the selected stop. Non-modal: the map stays usable while it is open. */
export function StopInspector({
  stop,
  onChange,
  onToggleMerge,
  onDelete,
  onClose,
  getMapCenter,
}: {
  stop: StudioStop;
  onChange: (updates: Partial<StudioStop>) => void;
  onToggleMerge: (stop: StudioStop) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
  getMapCenter: () => Center;
}) {
  return (
    <section aria-label="Stop details" className={FLOATING_PANEL}>
      <div className="flex items-center gap-3 border-b border-border pb-2 min-w-0">
        <span aria-hidden className="w-7 h-7 shrink-0 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-bold tabular-nums">
          {stop.order}
        </span>
        <h2 className="flex-1 min-w-0 text-base font-semibold text-foreground truncate">Stop {stop.order}</h2>
        <IconButton label="Close stop details" icon={<X className="w-5 h-5" />} onClick={onClose} />
      </div>

      <Field label="Stop name">
        <Input type="text" autoComplete="off" value={stop.name} onChange={(e) => onChange({ name: e.target.value })} />
      </Field>
      <Field label="Landmark">
        <Input type="text" autoComplete="off" value={stop.landmark || ""} onChange={(e) => onChange({ landmark: e.target.value })} />
      </Field>

      <fieldset className="space-y-1.5">
        <legend className="text-xs font-medium text-foreground">Fare zone</legend>
        <div className="grid grid-cols-3 gap-2">
          {STUDIO_ZONES.map((z) => {
            const on = stop.zoneCode === z.code;
            return (
              <button
                key={z.code}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ zoneCode: z.code })}
                className={cn(
                  "h-11 rounded-xl border text-sm font-medium inline-flex items-center justify-center gap-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  on ? "border-primary bg-brand-50 text-brand-700 dark:bg-brand-950 dark:text-brand-300" : "border-border bg-card text-muted-foreground hover:bg-subtle"
                )}
              >
                {on && <Check aria-hidden className="w-4 h-4" />}
                {z.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className={cn("p-3 rounded-xl border", stop.isBusMergeStop ? "border-brand-300 dark:border-brand-700 bg-brand-50 dark:bg-brand-950" : "border-border bg-subtle")}>
        <Switch
          checked={Boolean(stop.isBusMergeStop)}
          onChange={() => onToggleMerge(stop)}
          label={
            <span className="inline-flex items-center gap-1.5">
              <GitMerge aria-hidden className="w-4 h-4 text-primary" /> Merge stop
            </span>
          }
          description="Passengers can change buses here."
        />
      </div>

      <Button
        variant="secondary"
        block
        onClick={() => {
          const c = getMapCenter();
          if (c) onChange({ latitude: c.lat, longitude: c.lng });
        }}
      >
        <Crosshair aria-hidden className="w-4 h-4" /> Move to map centre
      </Button>

      <div className="flex items-center justify-between gap-2 pt-1">
        <Button variant="ghost" className="text-danger" onClick={() => onDelete(stop.id)}>
          <Trash2 aria-hidden className="w-4 h-4" /> Remove stop
        </Button>
        <Button onClick={onClose}>Done</Button>
      </div>
    </section>
  );
}

/** Details of the corridor's end depot. Edits are saved as you type (same as before the redesign). */
export function DepotInspector({
  depot,
  onChange,
  onOpenManager,
  onClose,
  getMapCenter,
}: {
  depot: StudioRestZoneAnchor;
  onChange: (updates: Partial<StudioRestZoneAnchor>) => void;
  onOpenManager: () => void;
  onClose: () => void;
  getMapCenter: () => Center;
}) {
  return (
    <section aria-label="Depot details" className={FLOATING_PANEL}>
      <div className="flex items-center gap-3 border-b border-border pb-2 min-w-0">
        <span aria-hidden className="w-7 h-7 shrink-0 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-bold">
          D
        </span>
        <div className="flex-1 min-w-0">
          <h2 className="text-base font-semibold text-foreground truncate">Overnight depot</h2>
          <p className="text-xs text-muted-foreground">Deadhead only · excluded from route km</p>
        </div>
        <IconButton label="Close depot details" icon={<X className="w-5 h-5" />} onClick={onClose} />
      </div>

      <Field label="Depot name">
        <Input type="text" autoComplete="off" value={depot.name} onChange={(e) => onChange({ name: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Depot code">
          <Input type="text" autoComplete="off" value={depot.code} onChange={(e) => onChange({ code: e.target.value })} />
        </Field>
        <Field label="Buses it can hold">
          <Input
            type="number"
            inputMode="numeric"
            min="1"
            placeholder="Not set"
            value={depot.fleetCapacity ?? ""}
            onChange={(e) => onChange({ fleetCapacity: Number(e.target.value) })}
          />
        </Field>
      </div>
      <Field label="Landmark and facilities">
        <Input type="text" autoComplete="off" value={depot.landmark || ""} onChange={(e) => onChange({ landmark: e.target.value })} />
      </Field>

      <div className="p-3 rounded-xl bg-subtle border border-border text-xs text-muted-foreground space-y-2">
        <p className="tabular-nums">
          Location: {Number(depot.latitude).toFixed(4)}, {Number(depot.longitude).toFixed(4)}
        </p>
        <p>Turn on “Move pins” to drag the depot pin, or move it to the centre of the map.</p>
        <Button
          variant="secondary"
          block
          onClick={() => {
            const c = getMapCenter();
            if (c) onChange({ latitude: c.lat, longitude: c.lng });
          }}
        >
          <Crosshair aria-hidden className="w-4 h-4" /> Move to map centre
        </Button>
      </div>

      <div className="flex items-center justify-between gap-2 pt-1">
        <Button variant="ghost" className="text-primary" onClick={onOpenManager}>
          All depots
        </Button>
        <Button onClick={onClose}>Done</Button>
      </div>
    </section>
  );
}


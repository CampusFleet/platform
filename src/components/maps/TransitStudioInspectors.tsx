"use client";

import React from "react";
import { AlertCircle, Check, Crosshair, GitMerge, Trash2, X } from "lucide-react";
import type { StudioRestZoneAnchor, StudioStop } from "@/lib/maps/TransitStudioMapController";
import type { TransitZone } from "@/lib/types";
import { Badge, Button, cn, Field, IconButton, Input, Select, Switch } from "@/components/ui";
import { FLOATING_PANEL, STUDIO_ZONES, zoneInfo } from "./transitStudioUi";

type Center = { lat: number; lng: number } | undefined | null;

/** Details of the selected stop. Non-modal: the map stays usable while it is open. */
export function StopInspector({
  stop,
  totalStops,
  zones = [],
  sharedRouteCount = 0,
  onChange,
  onReorder,
  onToggleMerge,
  onDelete,
  onClose,
  getMapCenter,
}: {
  stop: StudioStop;
  totalStops: number;
  zones?: TransitZone[];
  sharedRouteCount?: number;
  onChange: (updates: Partial<StudioStop>) => void;
  onReorder?: (stopId: string, nextOrder: number) => void;
  onToggleMerge: (stop: StudioStop) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
  getMapCenter: () => Center;
}) {
  const isDraftStop = stop.id.startsWith("studio-stop-");
  const zoneChoices =
    zones.length > 0
      ? zones.map((z) => ({
          id: z.id,
          code: z.code.toUpperCase(),
          label: zoneInfo(z.code).label,
          fee: z.semesterFee,
        }))
      : STUDIO_ZONES.map((z) => ({ id: undefined as string | undefined, code: z.code, label: z.label, fee: undefined as number | undefined }));

  return (
    <section aria-label="Stop details" className={FLOATING_PANEL}>
      <div className="flex items-center gap-3 border-b border-border pb-2 min-w-0">
        <span aria-hidden className="w-7 h-7 shrink-0 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-bold tabular-nums">
          {stop.order}
        </span>
        <div className="flex-1 min-w-0">
          <h2 className="text-base font-semibold text-foreground truncate">Stop {stop.order}</h2>
          <div className="flex flex-wrap gap-1 mt-0.5">
            {isDraftStop && <Badge tone="info">New stop · saves with corridor</Badge>}
            {!isDraftStop && sharedRouteCount > 1 && <Badge tone="warning">Shared on {sharedRouteCount} routes</Badge>}
          </div>
        </div>
        <IconButton label="Close stop details" icon={<X className="w-5 h-5" />} onClick={onClose} />
      </div>

      {!isDraftStop && sharedRouteCount > 1 && (
        <div className="p-2.5 rounded-xl border border-warning/40 bg-warning-soft text-xs text-foreground flex items-start gap-2">
          <AlertCircle aria-hidden className="w-4 h-4 text-warning shrink-0 mt-0.5" />
          <span>Editing name, pin, zone, or merge updates this stop across all {sharedRouteCount} corridors using it.</span>
        </div>
      )}

      {onReorder && totalStops > 1 && (
        <Field label="Corridor stop #">
          <Select
            value={String(stop.order)}
            onChange={(e) => onReorder(stop.id, Number(e.target.value))}
          >
            {Array.from({ length: totalStops }, (_, i) => i + 1).map((pos) => (
              <option key={pos} value={pos}>
                #{pos} of {totalStops}
              </option>
            ))}
          </Select>
        </Field>
      )}

      <Field label="Stop name">
        <Input type="text" autoComplete="off" value={stop.name} onChange={(e) => onChange({ name: e.target.value })} />
      </Field>
      <Field label="Landmark">
        <Input type="text" autoComplete="off" value={stop.landmark || ""} onChange={(e) => onChange({ landmark: e.target.value })} />
      </Field>

      <fieldset className="space-y-1.5">
        <legend className="text-xs font-medium text-foreground">Fare zone</legend>
        <div className="grid grid-cols-2 gap-2">
          {zoneChoices.map((z) => {
            const on =
              (z.id && stop.zoneId === z.id) ||
              (!stop.zoneId && (stop.zoneCode || "").toUpperCase() === z.code) ||
              (stop.zoneCode || "").toUpperCase() === z.code;
            return (
              <button
                key={z.id || z.code}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ zoneCode: z.code, ...(z.id ? { zoneId: z.id } : {}) })}
                className={cn(
                  "min-h-11 px-2.5 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center justify-between gap-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  on ? "border-primary bg-brand-50 text-brand-700 dark:bg-brand-950 dark:text-brand-300" : "border-border bg-card text-muted-foreground hover:bg-subtle"
                )}
              >
                <span className="inline-flex items-center gap-1 truncate">
                  {on && <Check aria-hidden className="w-3.5 h-3.5 shrink-0" />}
                  {z.label}
                </span>
                {typeof z.fee === "number" && z.fee > 0 && (
                  <span className="text-xs opacity-75 tabular-nums shrink-0">₹{z.fee}</span>
                )}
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


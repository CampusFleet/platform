"use client";
import React from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { BusFront, GripVertical, Plus, Users } from "lucide-react";
import { Badge, cn } from "@/components/ui";
import type { PlanBus, PlanRoute } from "@/lib/manager/fleet-plan";
import { isInService } from "@/lib/manager/fleet-board";

/** Drop target ids: `slot|<routeId>|<index>` or `pool`. Draggable ids: `bus|<busId>`. */
export const POOL_ID = "pool";
export const slotId = (routeId: string, i: number) => `slot|${routeId}|${i}`;
export const busDragId = (busId: number) => `bus|${busId}`;
export interface SlotData {
  routeId: string | null;
  occupantId: number | null;
}

/** One bus. Drag it, or tap to pick it (then tap a slot). 44 px tall. */
export function BusChip({
  bus,
  picked,
  moved,
  onTap,
  overlay,
  noDrag,
  tour,
}: {
  /** data-tour anchor for the coach-mark tour. */
  tour?: string;
  bus: PlanBus;
  /** Tap only (e.g. the phone sheet, which repeats buses already registered for dragging). */
  noDrag?: boolean;
  picked?: boolean;
  /** Its route differs from the saved plan. */
  moved?: boolean;
  onTap?: () => void;
  /** Rendered in the DragOverlay (no drag hooks). */
  overlay?: boolean;
}) {
  const off = overlay || noDrag;
  const drag = useDraggable({ id: `${busDragId(bus.id)}${off ? "|static" : ""}`, data: { busId: bus.id }, disabled: off });
  const out = !isInService(bus);
  return (
    <button
      ref={off ? undefined : drag.setNodeRef}
      type="button"
      {...(off ? {} : drag.attributes)}
      {...(off ? {} : drag.listeners)}
      onClick={onTap}
      aria-pressed={picked}
      data-tour={tour}
      aria-label={`Bus ${bus.number}${bus.capacity ? `, ${bus.capacity} seats` : ""}${out ? ", not in service" : ""}${picked ? ", picked" : ""}`}
      className={cn(
        "group w-full min-h-11 flex items-center gap-2 px-2.5 py-2 rounded-xl border bg-card text-left text-sm shadow-sm transition-[box-shadow,opacity,border-color] min-w-0 touch-manipulation select-none",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        picked ? "border-primary ring-2 ring-primary/40" : "border-border hover:border-primary/50",
        drag.isDragging && !overlay && "opacity-40",
        overlay && "shadow-lg ring-2 ring-primary cursor-grabbing",
        !off && "cursor-grab"
      )}
    >
      {(!off || overlay) && <GripVertical aria-hidden className="w-4 h-4 shrink-0 text-muted-foreground" />}
      <BusFront aria-hidden className="w-4 h-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-foreground truncate">Bus {bus.number}</span>
        <span className="block text-xs text-muted-foreground truncate">
          {bus.capacity ? `${bus.capacity} seats` : "Seats not set"}
          {bus.registrationNo ? ` · ${bus.registrationNo}` : ""}
        </span>
      </span>
      {out ? (
        <Badge tone="neutral">{bus.status === "MAINTENANCE" ? "Maintenance" : "Inactive"}</Badge>
      ) : moved ? (
        <Badge tone="brand" dot>Moved</Badge>
      ) : null}
    </button>
  );
}

/** A bus place on a route: empty (dashed) or holding a bus (drop on it to swap). */
export function Slot({
  id,
  data,
  children,
  label,
  pickedNumber,
  onPlace,
}: {
  id: string;
  data: SlotData;
  children?: React.ReactNode;
  /** Empty-slot text, e.g. "Needed" or "Add bus". */
  label?: string;
  /** Number of the picked bus, if any: empty slots turn into "Place Bus N here" buttons. */
  pickedNumber?: number | null;
  onPlace?: () => void;
}) {
  const drop = useDroppable({ id, data });
  const empty = data.occupantId == null;
  return (
    <li
      ref={drop.setNodeRef}
      className={cn("min-w-0 rounded-xl transition-shadow", drop.isOver && "ring-2 ring-primary ring-offset-2 ring-offset-card")}
    >
      {empty ? (
        <button
          type="button"
          onClick={onPlace}
          disabled={pickedNumber == null}
          className={cn(
            "w-full min-h-11 h-full flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border-2 border-dashed text-sm font-medium",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            pickedNumber != null
              ? "border-primary text-primary bg-brand-50 dark:bg-brand-950"
              : drop.isOver
              ? "border-primary text-primary"
              : label === "Needed"
              ? "border-danger/40 text-danger"
              : "border-border text-muted-foreground",
            "disabled:cursor-default"
          )}
        >
          <Plus aria-hidden className="w-4 h-4" />
          {pickedNumber != null ? `Place Bus ${pickedNumber} here` : label === "Needed" ? "Bus needed" : "Drop a bus"}
        </button>
      ) : (
        children
      )}
    </li>
  );
}

export type RouteHealth = { tone: "red" | "amber" | "green" | "neutral"; text: string };

export function routeHealth(riders: number, needed: number | null, placed: number): RouteHealth {
  if (riders === 0) return placed ? { tone: "neutral", text: "No riders yet" } : { tone: "neutral", text: "No riders" };
  if (needed == null) return { tone: "neutral", text: "Seats not set" };
  // Wording says which way: "needs 1 more bus" vs "1 extra bus" (not "1 more than needed", read as "1 more needed").
  if (placed < needed) return { tone: "red", text: `Needs ${needed - placed} more bus${needed - placed === 1 ? "" : "es"}` };
  if (placed > needed) return { tone: "amber", text: `${placed - needed} extra bus${placed - needed === 1 ? "" : "es"}` };
  return { tone: "green", text: "Covered" };
}

/** Route card header: name, riders vs seats, health. */
export function RouteHead({
  route,
  seats,
  health,
  changed,
  needed,
}: {
  route: PlanRoute;
  seats: number;
  health: RouteHealth;
  changed: boolean;
  /** Buses this route needs (null = bus seats not set). */
  needed: number | null;
}) {
  return (
    <div className="flex items-start justify-between gap-2 min-w-0">
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-foreground truncate">{route.name}</h2>
        <p className="text-xs text-muted-foreground flex items-center gap-1 tabular-nums">
          <Users aria-hidden className="w-3.5 h-3.5" />
          {route.riders} riders · {seats} seats · {needed == null ? "need not known" : `needs ${needed} bus${needed === 1 ? "" : "es"}`}
        </p>
      </div>
      <div className="flex flex-wrap justify-end gap-1 shrink-0">
        {changed && <Badge tone="brand">Changed</Badge>}
        <Badge tone={health.tone} dot={health.tone === "red"}>{health.text}</Badge>
      </div>
    </div>
  );
}

/** The unassigned-bus panel is one drop target: drop a bus here to take it off its route. */
export function PoolDrop({ children, className }: { children: React.ReactNode; className?: string }) {
  const drop = useDroppable({ id: POOL_ID, data: { routeId: null, occupantId: null } satisfies SlotData });
  return (
    <div ref={drop.setNodeRef} className={cn("rounded-2xl transition-shadow", drop.isOver && "ring-2 ring-primary", className)}>
      {children}
    </div>
  );
}

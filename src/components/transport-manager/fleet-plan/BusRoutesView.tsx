"use client";
import React, { useEffect, useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { BusFront, Search, Send, Undo2, X } from "lucide-react";
import { Alert, Badge, Button, Card, Checkbox, EmptyState, Field, Input, Sheet, useToast } from "@/components/ui";
import type { FleetPlan } from "@/lib/manager/fleet-plan";
import {
  affectedRoutes,
  assignmentsOf,
  averageCapacity,
  busesNeeded,
  diffAssignments,
  isInService,
  moveBus,
  replacementsOf,
  type Assignments,
} from "@/lib/manager/fleet-board";
import { BusChip, PoolDrop, RouteHead, Slot, routeHealth, slotId, type SlotData } from "./BusRouteBoardParts";
import { Notice, PageHead, Stat, useFleetPlan } from "./shared";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TA_BUS_ROUTES_TOUR_ID, taBusRoutesTourSteps } from "@/lib/tours/transport-admin";
import { guideHref } from "@/lib/guides/guide-href";

/**
 * Bus → route board. Route cards show one slot per bus needed (riders × 1.1 ÷ average seats) plus one
 * spare slot; the side panel lists buses not on a route. Drag a bus onto a slot (onto a bus to swap), or
 * tap a bus and then tap a slot (WCAG 2.2 SC 2.5.7 single-pointer alternative; works on phones).
 * Moves stay a draft until "Publish": one transaction (rpc set_bus_routes), then riders of the changed
 * routes are told. Permanent, from the next run: a bus that takes another bus's place (drop onto it) also takes
 * its runs that have not left yet, and must have the same or more seats.
 */
export default function BusRoutesView({ initial }: { initial: FleetPlan }) {
  const { plan, saving, notice, setNotice, save } = useFleetPlan(initial);
  const toast = useToast();
  useAutoTour(TA_BUS_ROUTES_TOUR_ID, taBusRoutesTourSteps(), plan.routes.length > 0);
  const saved = useMemo(() => assignmentsOf(plan.buses), [plan.buses]);
  const [draft, setDraft] = useState<Assignments>(saved);
  const [history, setHistory] = useState<Assignments[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [poolOpen, setPoolOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [notify, setNotify] = useState(true);

  // A fresh plan from the server (after publish) replaces the draft.
  useEffect(() => {
    setDraft(saved);
    setHistory([]);
    setPicked(null);
  }, [saved]);

  const busById = useMemo(() => new Map(plan.buses.map((b) => [b.id, b])), [plan.buses]);
  const routeIds = useMemo(() => new Set(plan.routes.map((r) => r.id)), [plan.routes]);
  const avgCap = useMemo(() => averageCapacity(plan.buses), [plan.buses]);
  const changes = useMemo(() => diffAssignments(saved, draft), [saved, draft]);
  const changedRoutes = useMemo(() => new Set(affectedRoutes(changes)), [changes]);
  const replacements = useMemo(() => replacementsOf(changes), [changes]);
  const ridersTold = plan.routes.filter((r) => changedRoutes.has(r.id)).reduce((n, r) => n + r.riders, 0);

  const busesOn = (routeId: string) =>
    plan.buses.filter((b) => draft[b.id] === routeId).sort((a, b) => a.number - b.number);
  // Not on a route (or on a route that is no longer active).
  const pool = plan.buses
    .filter((b) => !draft[b.id] || !routeIds.has(draft[b.id] as string))
    .sort((a, b) => a.number - b.number);
  const poolReady = pool.filter(isInService);
  const poolOut = pool.filter((b) => !isInService(b));
  const routeName = (id: string | null) => (id ? plan.routes.find((r) => r.id === id)?.name ?? "Route not active" : "No route");
  const busLabel = (id: number) => `Bus ${busById.get(id)?.number ?? id}`;

  const shownRoutes = plan.routes.filter((r) => !query.trim() || r.name.toLowerCase().includes(query.trim().toLowerCase()));
  // The tour's "Replace a bus" step points at the first bus on a route.
  const firstRouteBusId = shownRoutes.map((r) => busesOn(r.id)[0]?.id).find((id) => id != null) ?? null;
  const short = plan.routes.filter((r) => {
    const need = busesNeeded(r.riders, avgCap);
    return need != null && busesOn(r.id).length < need;
  }).length;

  const apply = (busId: number, to: string | null, swapWith?: number | null) => {
    const bus = busById.get(busId);
    if (!bus) return;
    if (to && !isInService(bus)) {
      toast(`Bus ${bus.number} is ${bus.status === "MAINTENANCE" ? "in maintenance" : "inactive"}, so it cannot run a route.`, { tone: "error" });
      return;
    }
    const swapBus = swapWith != null ? busById.get(swapWith) : null;
    if (swapBus && (draft[busId] ?? null) && !isInService(swapBus)) {
      toast(`Bus ${swapBus.number} is not in service, so it cannot take Bus ${bus.number}'s route.`, { tone: "error" });
      return;
    }
    // Replacing a bus: the new bus must seat at least as many (it takes that bus's booked runs).
    if (swapBus && to && bus.capacity != null && swapBus.capacity != null && bus.capacity < swapBus.capacity) {
      toast(`Bus ${bus.number} has ${bus.capacity} seats and Bus ${swapBus.number} has ${swapBus.capacity}. Use a bus with the same or more seats.`, { tone: "error" });
      return;
    }
    const next = moveBus(draft, busId, to, swapWith);
    if (next === draft || diffAssignments(draft, next).length === 0) return;
    setHistory((h) => [...h.slice(-49), draft]);
    setDraft(next);
    setPicked(null);
  };

  const tapBus = (busId: number) => {
    if (picked != null && picked !== busId && (draft[picked] ?? null) === (draft[busId] ?? null)) {
      // Same place (both in the panel or on the same route): nothing to swap, pick this bus instead.
      setPicked(busId);
      return;
    }
    if (picked != null && picked !== busId) {
      // A bus is picked and another bus is tapped: swap them (picked bus takes this bus's place).
      apply(picked, draft[busId] ?? null, busId);
      return;
    }
    setPicked((p) => (p === busId ? null : busId));
    setPoolOpen(false);
  };

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Press and hold on touch, so a swipe still scrolls the page.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } })
  );
  const busOf = (id: string | number | undefined) => (typeof id === "string" && id.startsWith("bus|") ? Number(id.slice(4)) : null);
  const onDragStart = (e: DragStartEvent) => {
    setDragging(busOf(e.active.id));
    setPicked(null);
  };
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    const busId = busOf(e.active.id);
    const over = e.over?.data.current as SlotData | undefined;
    if (busId == null || !over) return;
    apply(busId, over.routeId, over.occupantId);
  };
  const where = (overData: unknown) => {
    const d = overData as SlotData | undefined;
    if (!d) return "nothing";
    if (!d.routeId) return "Buses not on a route";
    return d.occupantId != null ? `${busLabel(d.occupantId)} on ${routeName(d.routeId)} (swap)` : `an empty slot on ${routeName(d.routeId)}`;
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${busLabel(busOf(active.id) ?? 0)}.`,
    onDragOver: ({ active, over }) => `${busLabel(busOf(active.id) ?? 0)} is over ${where(over?.data.current)}.`,
    onDragEnd: ({ active, over }) => (over ? `${busLabel(busOf(active.id) ?? 0)} dropped on ${where(over.data.current)}.` : "Drop cancelled."),
    onDragCancel: () => "Drop cancelled.",
  };

  const publish = async () => {
    const ok = await save(
      { action: "ROUTES", changes: changes.map((c) => ({ busId: c.busId, from: c.from, to: c.to })), notifyRiders: notify },
      (r) =>
        `Saved ${r.changed ?? changes.length} change${(r.changed ?? changes.length) === 1 ? "" : "s"}. ` +
        (r.runsMoved ? `${r.runsMoved} upcoming run${r.runsMoved === 1 ? "" : "s"} moved to the new bus. ` : "") +
        (notify ? `${r.ridersTold ?? 0} people told.` : "Nobody was told.")
    );
    if (ok) setReviewOpen(false);
  };

  const pickedBus = picked != null ? busById.get(picked) ?? null : null;
  const draggingBus = dragging != null ? busById.get(dragging) ?? null : null;

  // The phone sheet repeats the side panel's buses; only the side panel registers them for dragging.
  const poolList = (draggable: boolean) => (
    <div className="space-y-4">
      {pickedBus && draft[pickedBus.id] && (
        <Button variant="secondary" block onClick={() => apply(pickedBus.id, null)}>
          Take Bus {pickedBus.number} off {routeName(draft[pickedBus.id])}
        </Button>
      )}
      {poolReady.length === 0 ? (
        <p className="text-sm text-muted-foreground px-1">Every bus in service is on a route.</p>
      ) : (
        <ul className="space-y-2" aria-label="Buses not on a route">
          {poolReady.map((b) => (
            <li key={b.id}>
              <BusChip bus={b} noDrag={!draggable} picked={picked === b.id} moved={(saved[b.id] ?? null) !== (draft[b.id] ?? null)} onTap={() => tapBus(b.id)} />
            </li>
          ))}
        </ul>
      )}
      {poolOut.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-muted-foreground px-1">Not in service ({poolOut.length})</h3>
          <ul className="space-y-2">
            {poolOut.map((b) => (
              <li key={b.id}>
                <BusChip bus={b} noDrag={!draggable} onTap={() => toast(`Bus ${b.number} is not in service. Change its status in Bus fleet first.`, { tone: "info" })} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  return (
    <DndContext
      sensors={sensors}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDragging(null)}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: "Tap to pick this bus, then tap a slot to place it. Or drag it onto a slot; drop it on a bus to swap." },
      }}
    >
      <div className="max-w-7xl mx-auto py-2 space-y-4 pb-44 lg:pb-28">
        <PageHead tour="ta-bus-routes-stats" title="Bus routes" subtitle="Drag or tap a bus into a slot. Publish to save and tell riders." info={{ text: "Drop a bus on an empty slot, or on another bus to replace it (it needs the same or more seats). You can also tap a bus, then a slot.", href: guideHref("transport_admin") }}>
          <Stat label="Buses in service" value={plan.buses.filter(isInService).length} />
          <Stat label="On a route" value={plan.buses.filter((b) => draft[b.id] && routeIds.has(draft[b.id] as string)).length} />
          <Stat label="Not on a route" value={poolReady.length} />
          <Stat label="Routes short of buses" value={short} hint={avgCap == null ? "Bus seats not set" : "Riders × 1.1 ÷ average seats"} />
        </PageHead>
        <Notice notice={notice} onClose={() => setNotice(null)} />
        {!plan.ready && (
          <Alert tone="warning" title="Database update needed">
            Saving needs the fleet plan database updates (<code className="font-mono">20261122</code> and <code className="font-mono">20261214</code>).
          </Alert>
        )}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] items-start">
          <section aria-label="Routes" className="space-y-3 min-w-0">
            <Field label="Search routes">
              <div className="relative">
                <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Route name" autoComplete="off" className="pl-9" data-tour="ta-bus-routes-search" />
              </div>
            </Field>
            {shownRoutes.length === 0 ? (
              <EmptyState icon={<BusFront className="w-5 h-5" />} title={plan.routes.length ? "No routes match" : "No active routes"}>
                {plan.routes.length ? "Try another search." : "Create a route in Routes first."}
              </EmptyState>
            ) : (
              <ul className="grid gap-3 md:grid-cols-2">
                {shownRoutes.map((r, ri) => {
                  const on = busesOn(r.id);
                  const need = busesNeeded(r.riders, avgCap);
                  const needed = need ?? 1;
                  const empties = Math.max(0, needed - on.length);
                  const seats = on.reduce((n, b) => n + (b.capacity || 0), 0);
                  const body = (
                      <>
                        <RouteHead route={r} seats={seats} health={routeHealth(r.riders, need, on.length)} changed={changedRoutes.has(r.id)} needed={need} />
                        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2" aria-label={`Buses on ${r.name}`}>
                          {on.map((b, i) => (
                            <Slot key={b.id} id={slotId(r.id, i)} data={{ routeId: r.id, occupantId: b.id }}>
                              {b.id === firstRouteBusId ? (
                                <BusChip tour="ta-bus-routes-bus" bus={b} picked={picked === b.id} moved={(saved[b.id] ?? null) !== r.id} onTap={() => tapBus(b.id)} />
                              ) : (
                                <BusChip bus={b} picked={picked === b.id} moved={(saved[b.id] ?? null) !== r.id} onTap={() => tapBus(b.id)} />
                              )}
                            </Slot>
                          ))}
                          {Array.from({ length: empties }, (_, i) => (
                            <Slot
                              key={`need-${i}`}
                              id={slotId(r.id, on.length + i)}
                              data={{ routeId: r.id, occupantId: null }}
                              label="Needed"
                              pickedNumber={pickedBus && isInService(pickedBus) ? pickedBus.number : null}
                              onPlace={() => picked != null && apply(picked, r.id)}
                            />
                          ))}
                          <Slot
                            id={slotId(r.id, on.length + empties)}
                            data={{ routeId: r.id, occupantId: null }}
                            label="Add bus"
                            pickedNumber={pickedBus && isInService(pickedBus) && draft[pickedBus.id] !== r.id ? pickedBus.number : null}
                            onPlace={() => picked != null && apply(picked, r.id)}
                          />
                        </ul>
                      </>
                  );
                  // The tour's "One slot per bus needed" step points at the first route card.
                  return (
                    <li key={r.id} className="min-w-0">
                      {ri === 0 ? (
                        <Card data-tour="ta-bus-routes-route" className="h-full space-y-3">{body}</Card>
                      ) : (
                        <Card className="h-full space-y-3">{body}</Card>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Side panel (large screens): buses not on a route; also a drop target to take a bus off. */}
          <aside aria-label="Buses not on a route" data-tour="ta-bus-routes-pool-wide" className="hidden lg:block sticky top-20 min-w-0">
            <PoolDrop className="bg-card border border-border shadow-sm p-3 max-h-[calc(100dvh-7rem)] overflow-y-auto">
              <div className="flex items-center justify-between gap-2 mb-3 px-1">
                <h2 className="text-sm font-semibold text-foreground">Not on a route</h2>
                <Badge tone={poolReady.length ? "amber" : "green"}>{poolReady.length}</Badge>
              </div>
              <p className="text-xs text-muted-foreground mb-3 px-1">Drop a bus here to take it off its route.</p>
              {poolList(true)}
            </PoolDrop>
          </aside>
        </div>
      </div>

      {/* Bottom stack: picked bus, mobile panel button, unpublished changes. Above the bottom nav on phones. */}
      <div className="fixed inset-x-3 lg:left-auto lg:right-6 lg:w-[min(36rem,calc(100vw-3rem))] bottom-[calc(env(safe-area-inset-bottom)+5rem)] lg:bottom-4 z-30 flex flex-col items-stretch gap-2 pointer-events-none">
        <div aria-live="polite" className="pointer-events-auto">
          {pickedBus && (
            <div className="flex items-center gap-2 p-2 pl-4 rounded-2xl bg-primary text-primary-foreground shadow-lg">
              <span className="text-sm font-medium min-w-0 flex-1">
                Bus {pickedBus.number} picked. Tap a slot, or a bus to swap.
              </span>
              <Button size="sm" variant="secondary" onClick={() => setPicked(null)}>
                <X aria-hidden className="w-4 h-4" /> Cancel
              </Button>
            </div>
          )}
        </div>
        <div className="lg:hidden flex justify-end pointer-events-auto">
          <Button variant="secondary" className="shadow-lg" data-tour="ta-bus-routes-pool" onClick={() => setPoolOpen(true)} aria-haspopup="dialog">
            <BusFront aria-hidden className="w-4 h-4" /> Not on a route ({poolReady.length})
          </Button>
        </div>
        {changes.length > 0 && (
          <div className="pointer-events-auto flex flex-wrap items-center gap-2 p-3 rounded-2xl bg-card border border-border shadow-lg">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground">
                {changes.length} unpublished change{changes.length === 1 ? "" : "s"}
              </p>
              <p className="text-xs text-muted-foreground">
                {changedRoutes.size} route{changedRoutes.size === 1 ? "" : "s"} · about {ridersTold} rider{ridersTold === 1 ? "" : "s"}
              </p>
            </div>
            <Button
              variant="ghost"
              disabled={history.length === 0}
              onClick={() => {
                setDraft(history[history.length - 1]);
                setHistory((h) => h.slice(0, -1));
              }}
            >
              <Undo2 aria-hidden className="w-4 h-4" /> Undo
            </Button>
            <Button variant="secondary" onClick={() => { setDraft(saved); setHistory([]); setPicked(null); }}>
              Discard
            </Button>
            <Button onClick={() => setReviewOpen(true)} disabled={!plan.ready}>
              <Send aria-hidden className="w-4 h-4" /> Publish
            </Button>
          </div>
        )}
      </div>

      <Sheet open={poolOpen} onClose={() => setPoolOpen(false)} title={`Not on a route (${poolReady.length})`}>
        <p className="text-sm text-muted-foreground mb-3">Tap a bus to pick it, then tap a slot on a route.</p>
        {poolList(false)}
      </Sheet>

      <Sheet
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        title="Publish bus changes"
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setReviewOpen(false)}>Back</Button>
            <Button loading={saving} onClick={publish}>Publish</Button>
          </div>
        }
      >
        <div className="space-y-4">
          {replacements.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground">Replacements, from the next run</h3>
              <ul className="space-y-2">
                {replacements.map((r) => {
                  const inBus = busById.get(r.in);
                  const outBus = busById.get(r.out);
                  const fewer = inBus?.capacity != null && outBus?.capacity != null && inBus.capacity < outBus.capacity;
                  return (
                    <li key={`${r.route}-${r.in}`} className="p-3 rounded-xl bg-subtle text-sm min-w-0 space-y-1">
                      <span className="block font-semibold text-foreground">
                        {busLabel(r.in)} replaces {busLabel(r.out)}
                      </span>
                      <span className="block text-muted-foreground truncate">{routeName(r.route)}</span>
                      <span className="block text-muted-foreground">
                        {busLabel(r.in)} takes {busLabel(r.out)}&apos;s runs that have not left yet, today included. Riders keep their booking; seats are given again on the new bus.
                      </span>
                      {fewer && (
                        <span className="block text-warning font-medium">
                          Fewer seats ({inBus?.capacity} vs {outBus?.capacity}). Saving is refused if more riders are booked.
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          <h3 className="text-sm font-semibold text-foreground">All changes</h3>
          <ul className="space-y-2">
            {changes.map((c) => (
              <li key={c.busId} className="p-3 rounded-xl bg-subtle text-sm min-w-0">
                <span className="font-semibold text-foreground">{busLabel(c.busId)}</span>
                <span className="block text-muted-foreground truncate">
                  {routeName(c.from)} → <span className="text-foreground font-medium">{routeName(c.to)}</span>
                </span>
              </li>
            ))}
          </ul>
          <Checkbox
            checked={notify}
            onChange={(e) => setNotify(e.target.checked)}
            label={`Tell riders of the ${changedRoutes.size} changed route${changedRoutes.size === 1 ? "" : "s"} (about ${ridersTold})`}
            description="Riders and crew of moved runs are told. Others on the route get the new bus numbers."
          />
          <p className="text-sm text-muted-foreground">
            Permanent. A run already under way keeps its bus. A bus only moved to or from the side panel keeps today&apos;s runs; the change starts tomorrow (00:05 IST).
          </p>
        </div>
      </Sheet>

      <DragOverlay dropAnimation={null}>{draggingBus ? <BusChip bus={draggingBus} overlay /> : null}</DragOverlay>
    </DndContext>
  );
}


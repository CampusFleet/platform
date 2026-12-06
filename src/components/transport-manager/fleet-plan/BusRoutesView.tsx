"use client";

import React, { useMemo, useState } from "react";
import { BusFront, MapPinned, Route as RouteIcon, Users } from "lucide-react";
import { Alert, Badge, Button, EmptyState, Field, Select, Sheet } from "@/components/ui";
import type { FleetPlan, PlanBus } from "@/lib/manager/fleet-plan";
import { NotReady, Notice, PageHead, Stat, Toolbar, useFleetPlan } from "./shared";

/**
 * Bus → route. Each bus's home route, used by the nightly plan to create its runs.
 * Routes with riders but no bus are flagged first, so nothing is left without a bus.
 */
type Filter = "ALL" | "UNASSIGNED" | "ASSIGNED";

export default function BusRoutesView({ initial }: { initial: FleetPlan }) {
  const { plan, saving, notice, setNotice, save } = useFleetPlan(initial);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");
  const [editing, setEditing] = useState<PlanBus | null>(null);
  const [routeId, setRouteId] = useState("");

  const routeName = (id: string | null) => plan.routes.find((r) => r.id === id)?.name ?? null;
  const busesOn = (id: string) => plan.buses.filter((b) => b.routeId === id);
  const active = plan.buses.filter((b) => b.status !== "MAINTENANCE" && b.status !== "INACTIVE");
  const uncovered = plan.routes.filter((r) => r.riders > 0 && busesOn(r.id).length === 0);
  const seatsOn = (id: string) => busesOn(id).reduce((n, b) => n + (b.capacity || 0), 0);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return plan.buses
      .filter((b) => (filter === "ALL" ? true : filter === "UNASSIGNED" ? !b.routeId : Boolean(b.routeId)))
      .filter((b) => !q || `bus ${b.number} ${b.registrationNo || ""} ${routeName(b.routeId) || ""}`.toLowerCase().includes(q))
      .sort((a, b) => Number(Boolean(a.routeId)) - Number(Boolean(b.routeId)) || a.number - b.number);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, query, filter]);

  const open = (b: PlanBus) => {
    setEditing(b);
    setRouteId(b.routeId || "");
  };

  return (
    <div className="max-w-5xl mx-auto py-2 space-y-4">
      <PageHead title="Bus routes" subtitle="Which route each bus runs. The daily plan creates every run from this.">
        <Stat label="Buses in service" value={active.length} />
        <Stat label="On a route" value={plan.buses.filter((b) => b.routeId).length} />
        <Stat label="Without a route" value={plan.buses.filter((b) => !b.routeId).length} />
        <Stat label="Routes without a bus" value={uncovered.length} hint={uncovered.length ? "Riders affected" : undefined} />
      </PageHead>
      <Notice notice={notice} onClose={() => setNotice(null)} />

      {uncovered.length > 0 && (
        <Alert tone="warning" title="Routes with riders but no bus">
          <ul className="mt-2 flex flex-wrap gap-2">
            {uncovered.map((r) => (
              <li key={r.id}>
                <Badge tone="amber">{r.name} · {r.riders} riders</Badge>
              </li>
            ))}
          </ul>
        </Alert>
      )}

      <Toolbar<Filter>
        query={query}
        onQuery={setQuery}
        placeholder="Search bus number, registration or route"
        filter={filter}
        onFilter={setFilter}
        filters={[
          { value: "ALL", label: "All" },
          { value: "UNASSIGNED", label: "No route" },
          { value: "ASSIGNED", label: "On a route" },
        ]}
      />

      {shown.length === 0 ? (
        <EmptyState icon={<BusFront className="w-5 h-5" />} title="No buses match">Try another search or filter.</EmptyState>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {shown.map((b) => {
            const route = routeName(b.routeId);
            const r = plan.routes.find((x) => x.id === b.routeId);
            const short = r && r.riders > seatsOn(r.id);
            return (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => open(b)}
                  className="w-full text-left p-4 rounded-2xl bg-card border border-border shadow-sm hover:border-primary/50 transition-colors min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="flex items-start justify-between gap-3 min-w-0">
                    <div className="min-w-0">
                      <div className="text-base font-semibold text-foreground">Bus {b.number}</div>
                      <div className="text-xs text-muted-foreground truncate">
                        {b.registrationNo || "Registration not set"}{b.capacity ? ` · ${b.capacity} seats` : ""}
                      </div>
                    </div>
                    {b.status === "MAINTENANCE" || b.status === "INACTIVE" ? (
                      <Badge tone="neutral">{b.status === "MAINTENANCE" ? "In maintenance" : "Inactive"}</Badge>
                    ) : route ? (
                      <Badge tone={short ? "amber" : "green"} dot>{short ? "Route over capacity" : "On route"}</Badge>
                    ) : (
                      <Badge tone="red" dot>No route</Badge>
                    )}
                  </div>
                  <div className="mt-3 flex items-center gap-2 text-sm min-w-0">
                    <RouteIcon aria-hidden className="w-4 h-4 shrink-0 text-primary" />
                    <span className="truncate font-semibold text-foreground min-w-0">{route || "Not assigned"}</span>
                    {r && (
                      <span className="ml-auto text-xs text-muted-foreground shrink-0 flex items-center gap-1">
                        <Users aria-hidden className="w-3.5 h-3.5" /> {r.riders}/{seatsOn(r.id)}<span className="sr-only"> riders per seats</span>
                      </span>
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <Sheet
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing ? `Bus ${editing.number}: route` : ""}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button
              loading={saving}
              disabled={!plan.ready || (editing?.routeId || "") === routeId}
              onClick={async () => {
                if (!editing) return;
                const ok = await save({ action: "ROUTE", busId: editing.id, routeId: routeId || null }, () =>
                  routeId ? `Bus ${editing.number} now runs ${routeName(routeId)} from the next plan.` : `Bus ${editing.number} has no route now.`
                );
                if (ok) setEditing(null);
              }}
            >
              Save
            </Button>
          </div>
        }
      >
        {editing && (
          <div className="space-y-4">
            {!plan.ready && <NotReady />}
            <Field label="Route">
              <Select value={routeId} onChange={(e) => setRouteId(e.target.value)}>
                <option value="">No route</option>
                {plan.routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.stops} stops · {r.riders} riders · {busesOn(r.id).length} bus{busesOn(r.id).length === 1 ? "" : "es"}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="p-3 rounded-xl bg-subtle text-sm text-muted-foreground space-y-1">
              <p className="flex gap-2"><MapPinned aria-hidden className="w-4 h-4 shrink-0 mt-0.5" />The change applies from the next daily plan (00:05 IST).</p>
              {editing.today.length > 0 && (
                <p>
                  Today this bus has {editing.today.length} run{editing.today.length === 1 ? "" : "s"} with riders booked. They stay as they are; change them on
                  the dispatch board if needed.
                </p>
              )}
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}

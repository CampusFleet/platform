"use client";

import React from "react";
import { ArrowRight, BusFront, Check, Fuel, MapPin, Waypoints } from "lucide-react";
import { Badge, Button, Card, EmptyState } from "@/components/ui";
import type { MergeSuggestion } from "./merges-types";

type Actions = { onApprove: (id: string) => void; onReject: (id: string) => void };

function FuelBadge({ liters }: { liters?: number }) {
  return (
    <Badge tone="green">
      <Fuel aria-hidden className="w-3.5 h-3.5" />
      {liters ? `Saves about ${liters} L` : "Fuel saving not estimated"}
    </Badge>
  );
}

function CardActions({ id, approveLabel, onApprove, onReject }: Actions & { id: string; approveLabel: string }) {
  return (
    <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-3 border-t border-border">
      <Button variant="secondary" onClick={() => onReject(id)}>
        Reject
      </Button>
      <Button onClick={() => onApprove(id)}>
        <Check aria-hidden className="w-4 h-4" /> {approveLabel}
      </Button>
    </div>
  );
}

/** Same-route merge: one bus is stood down at a merge stop and its riders move to another bus. */
export function DisassemblyList({ suggestions, onApprove, onReject }: Actions & { suggestions: MergeSuggestion[] }) {
  return (
    <section className="space-y-3" aria-labelledby="merge-same-route">
      <div>
        <h2 id="merge-same-route" className="text-base font-semibold text-foreground">
          Merge two buses on the same route
        </h2>
        <p className="text-sm text-muted-foreground">
          When few riders turned up, one bus stops at the merge stop and its students move to the other bus.
        </p>
      </div>
      {suggestions.length === 0 ? (
        <Card>
          <EmptyState icon={<BusFront className="w-5 h-5" />} title="No buses to merge right now">
            Every bus has enough riders. Press <strong className="font-semibold text-foreground">Check attendance</strong> after the morning check-ins to look again.
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {suggestions.map((sug) => (
            <li key={sug.id} className="min-w-0">
              <Card className="h-full space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-foreground truncate">{sug.routeName}</h3>
                    <p className="text-sm text-muted-foreground mt-0.5 flex items-center gap-1.5 min-w-0">
                      <MapPin aria-hidden className="w-4 h-4 shrink-0" />
                      <span className="truncate">Merge stop: {sug.mergePointName || "Not set"}</span>
                    </p>
                  </div>
                  <FuelBadge liters={sug.fuelSavedLiters} />
                </div>
                <div className="grid grid-cols-1 min-[400px]:grid-cols-[1fr_auto_1fr] items-center gap-3 p-3 rounded-xl bg-subtle">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">Stands down</p>
                    <p className="text-sm font-semibold text-foreground truncate">{sug.sourceBusName}</p>
                    <p className="text-xs text-muted-foreground">{sug.sourceOccupancy} riders</p>
                  </div>
                  <ArrowRight aria-hidden className="w-5 h-5 text-muted-foreground hidden min-[400px]:block" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">Carries everyone</p>
                    <p className="text-sm font-semibold text-foreground truncate">{sug.targetBusName}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {sug.combinedOccupancy}/{sug.targetCapacity} seats · {sug.remainingSeats} free
                    </p>
                  </div>
                </div>
                <CardActions id={sug.id} approveLabel="Merge and stand down bus" onApprove={onApprove} onReject={onReject} />
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Two half-empty routes served by one bus that skips the empty stops. */
export function StitchList({ suggestions, onApprove, onReject }: Actions & { suggestions: MergeSuggestion[] }) {
  return (
    <section className="space-y-3" aria-labelledby="merge-join-routes">
      <div>
        <h2 id="merge-join-routes" className="text-base font-semibold text-foreground">
          Join two half-empty routes
        </h2>
        <p className="text-sm text-muted-foreground">
          One bus serves the stops in use on both routes and skips the empty ones, saving a full bus run.
        </p>
      </div>
      {suggestions.length === 0 ? (
        <Card>
          <EmptyState icon={<Waypoints className="w-5 h-5" />} title="No routes to join">
            No neighbouring routes are under half full today. Suggestions appear here when attendance is low on several routes.
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {suggestions.map((sug) => (
            <li key={sug.id} className="min-w-0">
              <Card className="h-full space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-foreground">
                      {sug.stitchedRouteName || [sug.routeName, sug.secondaryRouteName].filter(Boolean).join(" + ")}
                    </h3>
                    <p className="text-sm text-muted-foreground mt-0.5 flex items-center gap-1.5">
                      <Waypoints aria-hidden className="w-4 h-4 shrink-0" />
                      {sug.estimatedDetourMinutes ? `Adds about ${sug.estimatedDetourMinutes} min` : "Extra time not estimated"}
                    </p>
                  </div>
                  <FuelBadge liters={sug.fuelSavedLiters} />
                </div>
                <dl className="p-3 rounded-xl bg-subtle grid grid-cols-1 min-[400px]:grid-cols-2 gap-3 text-sm">
                  <div className="min-w-0">
                    <dt className="text-xs font-medium text-muted-foreground">Main route</dt>
                    <dd className="font-semibold text-foreground truncate">{sug.routeName}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs font-medium text-muted-foreground">Joined route</dt>
                    <dd className="font-semibold text-foreground truncate">{sug.secondaryRouteName || "Not set"}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs font-medium text-muted-foreground">Stands down</dt>
                    <dd className="font-semibold text-foreground truncate">{sug.sourceBusName}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs font-medium text-muted-foreground">Carries everyone</dt>
                    <dd className="font-semibold text-foreground truncate">{sug.targetBusName}</dd>
                    <dd className="text-xs text-muted-foreground tabular-nums">
                      {sug.combinedOccupancy}/{sug.targetCapacity} seats · {sug.remainingSeats} free
                    </dd>
                  </div>
                </dl>
                <CardActions id={sug.id} approveLabel="Join routes" onApprove={onApprove} onReject={onReject} />
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

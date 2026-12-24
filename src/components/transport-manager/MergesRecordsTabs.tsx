"use client";

import React from "react";
import { Clock, Fuel, MapPin, Plus } from "lucide-react";
import { Badge, Button, Card, CardHeader, EmptyState } from "@/components/ui";
import type { MergePoint, MergeSuggestion } from "./merges-types";
import { guideHref } from "@/lib/guides/guide-href";

/** Stops where buses are allowed to merge. */
export function MergePointsTab({ points, onAdd }: { points: MergePoint[]; onAdd: () => void }) {
  return (
    <Card>
      <CardHeader
        title="Merge stops"
        subtitle="Stops where riders can change bus."
        info={{ text: "At a merge stop, riders may move to another bus and the emptied bus can stand down.", href: guideHref("transport_manager") }}
        action={
          <Button onClick={onAdd}>
            <Plus aria-hidden className="w-4 h-4" /> Add merge stop
          </Button>
        }
      />
      {points.length === 0 ? (
        <EmptyState icon={<MapPin className="w-5 h-5" />} title="No merge stops yet">
          Add a stop where buses on a route can meet.
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {points.map((pt) => (
            <li key={pt.id} className="p-3 rounded-xl bg-subtle space-y-1.5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <Badge>{pt.code}</Badge>
                <Badge tone={pt.isActive === false ? "neutral" : "green"}>{pt.isActive === false ? "Inactive" : "Active"}</Badge>
              </div>
              <p className="text-sm font-semibold text-foreground truncate">{pt.name}</p>
              <p className="text-xs text-muted-foreground truncate">Route: {pt.routeName || pt.routeId}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Approved and rejected merges with the fuel saved. */
export function MergeHistoryTab({ history }: { history: MergeSuggestion[] }) {
  return (
    <Card>
      <CardHeader title="Merge history and fuel saved" subtitle="Approved and rejected merges, with the reviewer." />
      {history.length === 0 ? (
        <EmptyState icon={<Clock className="w-5 h-5" />} title="No merges reviewed yet">
          Approved and rejected suggestions are listed here.
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {history.map((s) => (
            <li
              key={s.id}
              className="p-3 rounded-xl border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <Badge tone={s.status === "APPROVED" ? "green" : "red"}>{s.status === "APPROVED" ? "Approved" : "Rejected"}</Badge>
                  <span className="text-sm font-semibold text-foreground">
                    {s.sourceBusName} → {s.targetBusName}
                  </span>
                  <span className="text-xs text-muted-foreground truncate">({s.routeName})</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {s.status === "APPROVED" ? "Approved" : "Rejected"} by {s.reviewedBy || "Not recorded"} on{" "}
                  {s.reviewedAt ? new Date(s.reviewedAt).toLocaleString() : new Date(s.createdAt).toLocaleString()}
                </p>
              </div>
              {s.status === "APPROVED" && (
                <p className="text-sm font-medium text-success flex items-center gap-1.5 shrink-0">
                  <Fuel aria-hidden className="w-4 h-4" />
                  {s.fuelSavedLiters ? `About ${s.fuelSavedLiters} L diesel saved` : "Fuel saving not estimated"}
                </p>
              )}
              {s.status === "REJECTED" && (
                <p className="text-sm text-muted-foreground">Reason: {s.rejectionReason || "Not given"}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

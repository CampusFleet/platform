"use client";

import React from "react";
import { Layers, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { formatDate } from "@/lib/utils";
import type { Campus, Stop, TransitZone } from "@/lib/types";
import { Badge, Button, Card, CardHeader, EmptyState, IconButton, cn } from "@/components/ui";
import { zoneFareText } from "@/lib/fares/zone-fare";

export function BillingZones({
  campuses,
  stops,
  transitZones,
  selectedCampusId,
  onSelectCampus,
  currentCampus,
  campusZones,
  campusStops,
  onCreate,
  onEdit,
  onDelete,
}: {
  campuses: Campus[];
  stops: Stop[];
  transitZones: TransitZone[];
  selectedCampusId: string;
  onSelectCampus: (id: string) => void;
  currentCampus?: Campus;
  campusZones: TransitZone[];
  campusStops: Stop[];
  onCreate: () => void;
  onEdit: (z: TransitZone) => void;
  onDelete: (z: TransitZone) => void;
}) {
  return (
    <div className="space-y-6">
      <Card className="space-y-4">
        <CardHeader
          title="Campus"
          subtitle="Each campus has its own stops, zones and semester fees."
          action={
            <Button onClick={onCreate}>
              <Plus aria-hidden className="w-4 h-4" />
              New zone
            </Button>
          }
        />
        {campuses.length === 0 ? (
          <EmptyState title="No campuses set up">Add a campus first, then create zones for it.</EmptyState>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2" role="radiogroup" aria-label="Campus">
            {campuses.map((c) => {
              const isSelected = c.id === selectedCampusId;
              const zoneCount = transitZones.filter((z) => z.campusId === c.id).length;
              const stopCount = stops.filter((s) => s.campusId === c.id).length;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => onSelectCampus(c.id)}
                  className={cn(
                    "min-h-11 p-3 rounded-xl text-left border flex items-center gap-3 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected ? "border-primary bg-brand-50 dark:bg-brand-950/40" : "border-border bg-card hover:bg-subtle"
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "w-10 h-10 shrink-0 rounded-xl flex items-center justify-center text-xs font-bold",
                      isSelected ? "bg-primary text-primary-foreground" : "bg-subtle text-muted-foreground"
                    )}
                  >
                    {c.code?.slice(0, 3) || c.name.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <span className="truncate">{c.name}</span>
                    </span>
                    <span className="block text-xs text-muted-foreground truncate">
                      {[c.city, `${zoneCount} zones`, `${stopCount} stops`].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      <section className="space-y-3" aria-labelledby="zones-title">
        <div className="min-w-0">
          <h2 id="zones-title" className="text-base font-semibold text-foreground">
            Zones for {currentCampus?.name || "this campus"} ({campusZones.length})
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">Students at this campus pay the fee of the zone their stop is in.</p>
        </div>

        {campusZones.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Layers className="w-6 h-6" />}
              title={`No zones for ${currentCampus?.name || "this campus"}`}
              action={<Button onClick={onCreate}>Create first zone</Button>}
            >
              Create fare zones and add stops so students can pay for a pass.
            </EmptyState>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {campusZones.map((zone) => {
              const assignedStops = campusStops.filter((s) => s.zoneCode === zone.code);
              const fee = Number(zone.semesterFee);
              const hasFee = zone.semesterFee !== null && zone.semesterFee !== undefined && !Number.isNaN(fee);
              return (
                <Card key={zone.id || zone.code} className="flex flex-col gap-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge tone="blue" className="font-mono">{zone.code}</Badge>
                        {zone.isActive !== false ? <Badge tone="green">Active</Badge> : <Badge>Inactive</Badge>}
                      </div>
                      <h3 className="text-sm font-semibold text-foreground">{zone.name}</h3>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <IconButton label={`Edit ${zone.name}`} icon={<Pencil className="w-4 h-4" />} onClick={() => onEdit(zone)} />
                      <IconButton
                        label={`Delete ${zone.name}`}
                        icon={<Trash2 className="w-4 h-4" />}
                        className="text-danger"
                        onClick={() => onDelete(zone)}
                      />
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-subtle">
                    <div className="text-xs font-medium text-muted-foreground">Semester fee</div>
                    <div className="text-2xl font-bold tabular-nums text-foreground">
                      {hasFee ? `₹${fee.toLocaleString("en-IN")}` : "Not set"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {zone.installmentsAllowed ? `Up to ${zone.installmentsAllowed} instalments` : "Instalments not set"}
                    </div>
                    <div className="mt-2 pt-2 border-t border-border flex items-center justify-between gap-2 text-sm">
                      <span className="text-muted-foreground">Per-trip fare</span>
                      {zone.perTripFarePaise ? (
                        <span className="font-semibold tabular-nums text-foreground">{zoneFareText(zone.perTripFarePaise)}</span>
                      ) : (
                        <Badge>Not set</Badge>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-foreground inline-flex items-center gap-1">
                        <MapPin aria-hidden className="w-3.5 h-3.5" />
                        Stops ({assignedStops.length})
                      </span>
                      <Button size="sm" variant="ghost" className="text-primary" onClick={() => onEdit(zone)}>
                        Manage stops
                      </Button>
                    </div>
                    {assignedStops.length === 0 ? (
                      <p className="p-2.5 rounded-xl border border-dashed border-border text-xs text-muted-foreground text-center">
                        No stops in this zone yet.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                        {assignedStops.map((st) => <Badge key={st.id}>{st.name}</Badge>)}
                      </div>
                    )}
                  </div>

                  {zone.corridorDescription && (
                    <p className="text-xs text-muted-foreground line-clamp-2">
                      <span className="font-medium text-foreground">Corridor:</span> {zone.corridorDescription}
                    </p>
                  )}

                  {zone.updatedAt && (
                    <p className="mt-auto pt-3 border-t border-border text-xs text-muted-foreground">
                      Updated {formatDate(zone.updatedAt)}
                    </p>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

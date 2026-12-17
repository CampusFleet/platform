"use client";

import React from "react";
import { ArrowDown, Building2, Plus, Truck } from "lucide-react";
import type { StudioRestZoneAnchor } from "@/lib/maps/TransitStudioMapController";
import type { RouteDirection } from "@/lib/maps/corridor-stops";
import type { Campus, Route, RouteKind } from "@/lib/types";
import { Badge, Button, Field, IconButton, Input, Segmented, Select, Sheet } from "@/components/ui";

export interface TransitStudioHubProps {
  /** Phone: bottom sheet. Larger screens: popover under the toolbar button. */
  asSheet: boolean;
  open: boolean;
  onClose: () => void;
  campus: Campus;
  routeKind: RouteKind;
  onRouteKindChange: (k: RouteKind) => void;
  previewDirection: RouteDirection;
  onPreviewDirectionChange: (d: RouteDirection) => void;
  routes: Route[];
  activeRouteId: string | null;
  onSelectRoute: (value: string) => void;
  name: string;
  onNameChange: (v: string) => void;
  code: string;
  onCodeChange: (v: string) => void;
  depotList: StudioRestZoneAnchor[];
  selectedRestZone: StudioRestZoneAnchor | null;
  isDepotAutoSelected?: boolean;
  onSelectRestZone: (rz: StudioRestZoneAnchor | null) => void;
  onResetAutoDepot?: () => void;
  onManageDepots: () => void;
  onAddDepot: () => void;
}

function HubFields(p: TransitStudioHubProps) {
  const isInterCampus = p.routeKind === "INTER_CAMPUS";
  const isEveningPreview = !isInterCampus && p.previewDirection === "CAMPUS_TO_HOME";

  return (
    <div className="space-y-3">
      <Field label={`Corridor (${p.routes.length} saved)`}>
        <Select value={p.activeRouteId || "__NEW__"} onChange={(e) => p.onSelectRoute(e.target.value)}>
          <option value="__NEW__">+ New corridor</option>
          {p.routes.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ({r.code}){r.totalDistanceKm ? ` · ${r.totalDistanceKm} km` : ""}
            </option>
          ))}
        </Select>
      </Field>

      <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
        <Field label="Corridor name">
          <Input type="text" autoComplete="off" value={p.name} onChange={(e) => p.onNameChange(e.target.value)} />
        </Field>
        <Field label="Route code">
          <Input type="text" autoComplete="off" value={p.code} onChange={(e) => p.onCodeChange(e.target.value)} />
        </Field>
      </div>

      <Segmented
        label="Route type"
        value={p.routeKind}
        onChange={(val) => p.onRouteKindChange(val)}
        options={[
          { value: "COMMUTER", label: "Depot ⇄ Campus" },
          { value: "INTER_CAMPUS", label: "Campus ⇄ Campus" },
        ]}
      />

      {!isInterCampus && (
        <Segmented
          label="Trip preview (both shifts share this corridor)"
          value={p.previewDirection === "CAMPUS_TO_HOME" ? "CAMPUS_TO_HOME" : "HOME_TO_CAMPUS"}
          onChange={(val) => p.onPreviewDirectionChange(val)}
          options={[
            { value: "HOME_TO_CAMPUS", label: "Morning · From depot" },
            { value: "CAMPUS_TO_HOME", label: "Evening · From campus" },
          ]}
        />
      )}

      {/* Operational Start -> End card matching active trip preview */}
      <div className="p-3 rounded-xl border border-success/30 bg-success-soft space-y-2 min-w-0">
        {isInterCampus ? (
          <div className="flex items-center gap-3 min-w-0">
            <div aria-hidden className="w-9 h-9 shrink-0 rounded-xl bg-success text-white dark:text-black flex items-center justify-center">
              <Building2 className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-success">Campus shuttle hub</p>
              <p className="text-sm font-semibold text-foreground truncate">{p.campus.name}</p>
            </div>
            <Badge tone="info">Inter-campus</Badge>
          </div>
        ) : isEveningPreview ? (
          <>
            <div className="flex items-center gap-2.5 min-w-0">
              <span aria-hidden className="w-7 h-7 shrink-0 rounded-lg bg-success text-white dark:text-black flex items-center justify-center">
                <Building2 className="w-4 h-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-success">Start: campus gate</p>
                <p className="text-sm font-semibold text-foreground truncate">{p.campus.name}</p>
              </div>
              <Badge tone="success">Evening</Badge>
            </div>
            <div className="flex items-center gap-2.5 pl-1 text-xs text-muted-foreground min-w-0">
              <ArrowDown aria-hidden className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                Drop-offs outward → End at {p.selectedRestZone ? p.selectedRestZone.name : "campus / depot"}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2.5 min-w-0">
              <span aria-hidden className="w-7 h-7 shrink-0 rounded-lg bg-primary text-primary-foreground flex items-center justify-center">
                <Truck className="w-4 h-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-brand-700 dark:text-brand-300">Start: overnight depot (pull-out)</p>
                <p className="text-sm font-semibold text-foreground truncate">
                  {p.selectedRestZone ? p.selectedRestZone.name : "Select an overnight depot below"}
                </p>
              </div>
              <Badge tone={p.isDepotAutoSelected ? "info" : "brand"}>
                {p.isDepotAutoSelected ? "Auto" : "Depot"}
              </Badge>
            </div>
            <div className="flex items-center gap-2.5 pl-1 text-xs text-success min-w-0">
              <ArrowDown aria-hidden className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Pickups along road → Destination: {p.campus.name}</span>
            </div>
          </>
        )}
      </div>

      {!isInterCampus && (
        <div className="p-3 rounded-xl border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-950 space-y-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <Truck aria-hidden className="w-4 h-4 shrink-0 text-brand-700 dark:text-brand-300" />
            <p className="flex-1 min-w-0 text-xs font-medium text-brand-700 dark:text-brand-300 truncate">
              Overnight depot (excluded from fare km)
            </p>
            <Button variant="secondary" onClick={p.onManageDepots}>
              Manage
            </Button>
            <IconButton variant="secondary" label="Add depot" icon={<Plus className="w-4 h-4" />} onClick={p.onAddDepot} />
          </div>
          <Field label="Depot">
            <Select
              value={p.selectedRestZone?.id || ""}
              onChange={(e) => {
                if (!e.target.value) {
                  p.onSelectRestZone(null);
                  return;
                }
                const rz = p.depotList.find((d) => d.id === e.target.value);
                p.onSelectRestZone(rz || null);
              }}
            >
              <option value="">No depot assigned</option>
              {p.depotList.map((rz) => (
                <option key={rz.id} value={rz.id}>
                  {rz.name} ({rz.code})
                </option>
              ))}
            </Select>
          </Field>
          {!p.isDepotAutoSelected && p.depotList.length > 0 && p.onResetAutoDepot && (
            <button
              type="button"
              onClick={p.onResetAutoDepot}
              className="text-xs font-medium text-primary hover:underline"
            >
              Auto-pick nearest depot for this road
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function TransitStudioHub(p: TransitStudioHubProps) {
  if (p.asSheet) {
    return (
      <Sheet
        open={p.open}
        onClose={p.onClose}
        title="Corridor settings"
        footer={
          <Button block onClick={p.onClose}>
            Done
          </Button>
        }
      >
        <HubFields {...p} />
      </Sheet>
    );
  }
  if (!p.open) return null;
  return (
    <div
      role="dialog"
      aria-label="Corridor settings"
      className="pointer-events-auto absolute top-full left-0 mt-2 z-50 w-96 max-w-[calc(100vw-2rem)] max-h-[68dvh] overflow-y-auto rounded-2xl bg-card border border-border shadow-lg p-4 space-y-3"
    >
      <h2 className="text-base font-semibold text-foreground">Corridor settings</h2>
      <HubFields {...p} />
      <div className="flex justify-end">
        <Button onClick={p.onClose}>Done</Button>
      </div>
    </div>
  );
}

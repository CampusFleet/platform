"use client";

import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowLeftRight, Building2, Check, Eye, Lock, Plus, Search, Settings, Trash2, Truck, X } from "lucide-react";
import type { StudioRestZoneAnchor } from "@/lib/maps/TransitStudioMapController";
import type { RouteDirection } from "@/lib/maps/corridor-stops";
import type { Campus, Route, RouteKind } from "@/lib/types";
import { Alert, Badge, Button, cn, Field, IconButton, Input, Segmented, Select, Sheet } from "@/components/ui";

export type StudioHubView = "LIST" | "SETTINGS";

export interface TransitStudioHubProps {
  /** Phone: bottom sheet. Larger screens: popover under the toolbar button. */
  asSheet: boolean;
  open: boolean;
  view: StudioHubView;
  onBackToList: () => void;
  onOpenRouteSettings: (routeId: string | null) => void;
  onClose: () => void;
  studioRole?: "transport_admin" | "super_admin";
  campus: Campus;
  campuses?: Campus[];
  originCampusId?: string;
  destinationCampusId?: string;
  onOriginCampusChange?: (id: string) => void;
  onDestinationCampusChange?: (id: string) => void;
  onSwapCampuses?: () => void;
  onDeleteRoute?: (routeId: string) => void;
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

function CorridorsListBody(p: TransitStudioHubProps) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();

  const filteredRoutes = useMemo(() => {
    if (!needle) return p.routes;
    return p.routes.filter(
      (r) =>
        r.name.toLowerCase().includes(needle) ||
        (r.code || "").toLowerCase().includes(needle)
    );
  }, [p.routes, needle]);

  return (
    <div className="space-y-2.5">
      {p.routes.length > 5 && (
        <div className="relative">
          <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
          <Input
            type="search"
            autoComplete="off"
            placeholder="Search corridors…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
            aria-label="Search corridors"
          />
        </div>
      )}

      {p.activeRouteId === null && (
        <div className="flex items-center gap-2 rounded-xl border border-primary bg-brand-50/70 dark:bg-brand-950/40 transition-colors">
          <button
            type="button"
            onClick={p.onClose}
            className="flex-1 min-w-0 px-3 py-2.5 text-left min-h-11 rounded-l-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-semibold text-foreground truncate">{p.name || "New Corridor"}</span>
              <Badge tone="brand">Draft</Badge>
            </div>
            <p className="text-xs text-muted-foreground font-mono truncate mt-0.5">{p.code || "Unsaved"}</p>
          </button>
          <div className="shrink-0 pr-2 py-2">
            <Button
              size="sm"
              variant="primary"
              aria-label={`Settings for ${p.name || "draft corridor"}`}
              onClick={() => p.onOpenRouteSettings(null)}
              className="h-11 sm:h-9 px-2.5 gap-1.5"
            >
              <Settings aria-hidden className="w-4 h-4 shrink-0" />
              <span>Settings</span>
            </Button>
          </div>
        </div>
      )}

      <ul className="space-y-1.5" aria-label="Saved corridors">
        {filteredRoutes.map((r) => {
          const isSelected = p.activeRouteId === r.id;
          const isInter = r.routeKind === "INTER_CAMPUS";
          const isReadOnlyRow = p.studioRole !== "super_admin" && isInter;
          const kindLabel = isInter ? "Campus ⇄ Campus" : "Depot ⇄ Campus";
          const originName = isInter && p.campuses?.find((c) => c.id === (r.originCampusId || r.campusId))?.name;
          const destName = isInter && p.campuses?.find((c) => c.id === r.destinationCampusId)?.name;
          return (
            <li
              key={r.id}
              className={cn(
                "flex items-center gap-2 rounded-xl border transition-colors",
                isSelected
                  ? "border-primary bg-brand-50/60 dark:bg-brand-950/40"
                  : "border-border bg-card hover:bg-subtle/60"
              )}
            >
              <button
                type="button"
                onClick={() => p.onSelectRoute(r.id)}
                className="flex-1 min-w-0 px-3 py-2.5 text-left min-h-11 rounded-l-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground leading-snug break-words">{r.name}</span>
                  <span className="inline-flex items-center gap-1 shrink-0">
                    {isReadOnlyRow && <Badge tone="info">Super Admin</Badge>}
                    {isSelected && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
                        <Check aria-hidden className="w-3.5 h-3.5" />
                        Active
                      </span>
                    )}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5 tabular-nums">
                  <span className="font-mono">{r.code}</span>
                  <span aria-hidden>·</span>
                  <span>{r.totalDistanceKm != null ? `${r.totalDistanceKm} km` : "— km"}</span>
                  <span aria-hidden>·</span>
                  <span>{r.stops?.length ?? 0} stops</span>
                  <span aria-hidden>·</span>
                  <span>{originName && destName ? `${originName} → ${destName}` : kindLabel}</span>
                </p>
              </button>
              <div className="shrink-0 pr-2 py-2 flex items-center gap-1">
                {p.studioRole === "super_admin" && p.onDeleteRoute && (
                  <IconButton
                    size="sm"
                    variant="ghost"
                    className="text-danger hover:bg-danger-soft"
                    label={`Delete ${r.name}`}
                    icon={<Trash2 className="w-4 h-4" />}
                    onClick={() => p.onDeleteRoute?.(r.id)}
                  />
                )}
                <Button
                  size="sm"
                  variant={isSelected ? "primary" : "secondary"}
                  aria-label={`${isReadOnlyRow ? "Details" : "Settings"} for ${r.name}`}
                  onClick={() => p.onOpenRouteSettings(r.id)}
                  className="h-11 sm:h-9 px-2.5 gap-1.5"
                >
                  {isReadOnlyRow ? <Eye aria-hidden className="w-4 h-4 shrink-0" /> : <Settings aria-hidden className="w-4 h-4 shrink-0" />}
                  <span>{isReadOnlyRow ? "View" : "Settings"}</span>
                </Button>
              </div>
            </li>
          );
        })}
        {filteredRoutes.length === 0 && (
          <li className="p-4 text-center text-sm text-muted-foreground rounded-xl border border-dashed border-border">
            No corridors match &ldquo;{query.trim()}&rdquo;.
          </li>
        )}
      </ul>
    </div>
  );
}

function SettingsFieldsBody(p: TransitStudioHubProps) {
  const isInterCampus = p.routeKind === "INTER_CAMPUS" || p.studioRole === "super_admin";
  const isReadOnlyInterCampus = p.studioRole !== "super_admin" && isInterCampus;
  const isOutgoingPreview = !isInterCampus && p.previewDirection === "CAMPUS_TO_HOME";
  const originCampusObj = p.campuses?.find((c) => c.id === p.originCampusId) || p.campus;
  const destCampusObj = p.campuses?.find((c) => c.id === p.destinationCampusId);

  if (isReadOnlyInterCampus) {
    return (
      <div className="space-y-3">
        <Alert tone="info" title="Managed by Super Admin">
          Inter-campus routes are created and edited by Super Admin. You can inspect stops on the map or assign your campus buses in Bus routes.
        </Alert>
        <div className="p-3 rounded-xl border border-border bg-subtle space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-foreground truncate">{p.name || "Inter-campus shuttle"}</span>
            <Badge tone="info">
              <Lock aria-hidden className="w-3 h-3" /> Read only
            </Badge>
          </div>
          <p className="text-xs font-mono text-muted-foreground">{p.code || "—"}</p>
          <p className="text-xs text-muted-foreground">
            {originCampusObj.name}
            {destCampusObj ? ` → ${destCampusObj.name}` : ""}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
        <Field label="Corridor name">
          <Input type="text" autoComplete="off" value={p.name} onChange={(e) => p.onNameChange(e.target.value)} />
        </Field>
        <Field label="Route code">
          <Input type="text" autoComplete="off" value={p.code} onChange={(e) => p.onCodeChange(e.target.value)} />
        </Field>
      </div>

      {isInterCampus && p.studioRole === "super_admin" && p.campuses && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 gap-2.5">
            <Field label="Origin campus">
              <Select
                value={p.originCampusId || originCampusObj.id}
                onChange={(e) => p.onOriginCampusChange?.(e.target.value)}
              >
                {p.campuses.map((c) => (
                  <option key={c.id} value={c.id} disabled={c.id === p.destinationCampusId}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Destination campus">
              <Select
                value={p.destinationCampusId || ""}
                onChange={(e) => p.onDestinationCampusChange?.(e.target.value)}
              >
                <option value="">Choose destination campus</option>
                {p.campuses.map((c) => (
                  <option key={c.id} value={c.id} disabled={c.id === (p.originCampusId || originCampusObj.id)}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {p.onSwapCampuses && p.destinationCampusId && (
            <Button size="sm" variant="secondary" onClick={p.onSwapCampuses} className="h-9">
              <ArrowLeftRight aria-hidden className="w-3.5 h-3.5" />
              Swap origin and destination
            </Button>
          )}
        </div>
      )}

      {!isInterCampus && (
        <Segmented
          label="Trip preview (both shifts share this corridor)"
          value={p.previewDirection === "CAMPUS_TO_HOME" ? "CAMPUS_TO_HOME" : "HOME_TO_CAMPUS"}
          onChange={(val) => p.onPreviewDirectionChange(val)}
          options={[
            { value: "HOME_TO_CAMPUS", label: "Incoming · From depot" },
            { value: "CAMPUS_TO_HOME", label: "Outgoing · From campus" },
          ]}
        />
      )}

      {/* Operational Start -> End card matching active trip preview */}
      <div className="p-3 rounded-xl border border-success/30 bg-success-soft space-y-2 min-w-0">
        {isInterCampus ? (
          <>
            <div className="flex items-center gap-2.5 min-w-0">
              <div aria-hidden className="w-7 h-7 shrink-0 rounded-lg bg-success text-white dark:text-black flex items-center justify-center">
                <Building2 className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-success">Origin campus</p>
                <p className="text-sm font-semibold text-foreground truncate">{originCampusObj.name}</p>
              </div>
              <Badge tone="info">Inter-campus</Badge>
            </div>
            <div className="flex items-center gap-2.5 pl-1 text-xs text-foreground min-w-0">
              <ArrowDown aria-hidden className="w-3.5 h-3.5 shrink-0 text-primary" />
              <span className="truncate font-medium">
                Destination: {destCampusObj ? destCampusObj.name : "Select destination campus"}
              </span>
            </div>
          </>
        ) : isOutgoingPreview ? (
          <>
            <div className="flex items-center gap-2.5 min-w-0">
              <span aria-hidden className="w-7 h-7 shrink-0 rounded-lg bg-success text-white dark:text-black flex items-center justify-center">
                <Building2 className="w-4 h-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-success">Start: campus gate</p>
                <p className="text-sm font-semibold text-foreground truncate">{p.campus.name}</p>
              </div>
              <Badge tone="success">Outgoing</Badge>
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
                {p.isDepotAutoSelected ? "Incoming · Auto" : "Incoming"}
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
            <Button size="sm" variant="secondary" onClick={p.onManageDepots} className="h-9">
              Manage
            </Button>
            <IconButton size="sm" variant="secondary" label="Add depot" icon={<Plus className="w-4 h-4" />} onClick={p.onAddDepot} />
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
  const isSettings = p.view === "SETTINGS";

  if (p.asSheet) {
    return (
      <Sheet
        open={p.open}
        onClose={p.onClose}
        title={isSettings ? "Corridor settings" : `Corridors (${p.routes.length})`}
        footer={
          isSettings ? (
            <div className="flex items-center gap-2 w-full">
              <Button variant="secondary" onClick={p.onBackToList} className="shrink-0">
                <ArrowLeft aria-hidden className="w-4 h-4" />
                Corridors
              </Button>
              <Button block onClick={p.onClose}>
                Done
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2 w-full">
              <Button variant="secondary" onClick={() => p.onSelectRoute("__NEW__")} className="flex-1">
                <Plus aria-hidden className="w-4 h-4" />
                New corridor
              </Button>
              <Button onClick={p.onClose} className="shrink-0">
                Close
              </Button>
            </div>
          )
        }
      >
        {isSettings ? <SettingsFieldsBody {...p} /> : <CorridorsListBody {...p} />}
      </Sheet>
    );
  }

  if (!p.open) return null;

  return (
    <div
      role="dialog"
      aria-label={isSettings ? "Corridor settings" : "Corridors"}
      className="pointer-events-auto absolute top-full left-0 mt-2 z-50 w-[26rem] max-w-[calc(100vw-2rem)] max-h-[min(64dvh,34rem)] flex flex-col rounded-2xl bg-card border border-border shadow-lg overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2 shrink-0 bg-card">
        {isSettings ? (
          <div className="flex items-center gap-1.5 min-w-0">
            <Button
              size="sm"
              variant="ghost"
              onClick={p.onBackToList}
              aria-label="Back to corridors list"
              className="px-2 -ml-1.5 h-9 shrink-0"
            >
              <ArrowLeft aria-hidden className="w-4 h-4" />
              <span>Corridors</span>
            </Button>
            <h2 className="text-base font-semibold text-foreground truncate">Corridor settings</h2>
          </div>
        ) : (
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-base font-semibold text-foreground truncate">Corridors</h2>
            <Badge>{p.routes.length}</Badge>
          </div>
        )}
        <div className="flex items-center gap-1.5 shrink-0">
          {!isSettings && (
            <Button size="sm" variant="secondary" onClick={() => p.onSelectRoute("__NEW__")} className="h-9">
              <Plus aria-hidden className="w-4 h-4" />
              New corridor
            </Button>
          )}
          <IconButton
            size="sm"
            variant="ghost"
            label={isSettings ? "Close corridor settings" : "Close corridors list"}
            icon={<X className="w-4 h-4" />}
            onClick={p.onClose}
          />
        </div>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
        {isSettings ? <SettingsFieldsBody {...p} /> : <CorridorsListBody {...p} />}
      </div>

      {/* Footer */}
      {isSettings && (
        <div className="px-4 py-2.5 border-t border-border bg-card flex items-center justify-between gap-2 shrink-0">
          <Button size="sm" variant="secondary" onClick={p.onBackToList} className="h-9">
            <ArrowLeft aria-hidden className="w-4 h-4" />
            All corridors
          </Button>
          <Button size="sm" onClick={p.onClose} className="h-9 px-4">
            Done
          </Button>
        </div>
      )}
    </div>
  );
}

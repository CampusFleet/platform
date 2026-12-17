"use client";

import React from "react";
import { Building2, Plus, Truck } from "lucide-react";
import type { StudioRestZoneAnchor } from "@/lib/maps/TransitStudioMapController";
import type { Campus, Route } from "@/lib/types";
import { Badge, Button, Field, IconButton, Input, Segmented, Select, Sheet } from "@/components/ui";

export interface TransitStudioHubProps {
  /** Phone: bottom sheet. Larger screens: popover under the toolbar button. */
  asSheet: boolean;
  open: boolean;
  onClose: () => void;
  campus: Campus;
  direction: Route["direction"];
  onDirectionChange: (d: Route["direction"]) => void;
  routes: Route[];
  activeRouteId: string | null;
  onSelectRoute: (value: string) => void;
  name: string;
  onNameChange: (v: string) => void;
  code: string;
  onCodeChange: (v: string) => void;
  depotList: StudioRestZoneAnchor[];
  selectedRestZone: StudioRestZoneAnchor | null;
  onSelectRestZone: (rz: StudioRestZoneAnchor | null) => void;
  onManageDepots: () => void;
  onAddDepot: () => void;
}

function HubFields(p: TransitStudioHubProps) {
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
        label="Direction"
        value={p.direction === "CAMPUS_TO_HOME" ? "CAMPUS_TO_HOME" : "HOME_TO_CAMPUS"}
        onChange={(val) => p.onDirectionChange(val)}
        options={[
          { value: "HOME_TO_CAMPUS", label: "To campus" },
          { value: "CAMPUS_TO_HOME", label: "From campus" },
        ]}
      />

      <div className="p-3 rounded-xl border border-success/30 bg-success-soft flex items-center gap-3 min-w-0">
        <div aria-hidden className="w-9 h-9 shrink-0 rounded-xl bg-success text-white dark:text-black flex items-center justify-center">
          <Building2 className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-success">
            {p.direction === "CAMPUS_TO_HOME" ? "Start: campus" : "Destination: campus"}
          </p>
          <p className="text-sm font-semibold text-foreground truncate">{p.campus.name}</p>
        </div>
        <Badge tone="success">Fixed</Badge>
      </div>

      <div className="p-3 rounded-xl border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-950 space-y-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <Truck aria-hidden className="w-4 h-4 shrink-0 text-brand-700 dark:text-brand-300" />
          <p className="flex-1 min-w-0 text-xs font-medium text-brand-700 dark:text-brand-300 truncate">Overnight depot (deadhead only)</p>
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
      </div>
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

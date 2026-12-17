"use client";

import React from "react";
import { Check, Crosshair, Pencil, Trash2, Truck } from "lucide-react";
import type { StudioRestZoneAnchor } from "@/lib/maps/TransitStudioMapController";
import type { Campus } from "@/lib/types";
import { Badge, Button, cn, EmptyState, Field, IconButton, Input, Segmented, Select, Sheet } from "@/components/ui";

export interface DepotFormData {
  id: string;
  name: string;
  code: string;
  latitude: number;
  longitude: number;
  landmark: string;
  fleetCapacity: number;
  operatingHours: string;
  campusId: string;
}

export interface TransitStudioDepotManagerProps {
  open: boolean;
  onClose: () => void;
  tab: "LIST" | "FORM";
  onShowList: () => void;
  onOpenCreate: () => void;
  onOpenEdit: (depot: StudioRestZoneAnchor) => void;
  onDelete: (depot: StudioRestZoneAnchor) => void;
  onSelect: (depot: StudioRestZoneAnchor) => void;
  depotList: StudioRestZoneAnchor[];
  selectedRestZoneId?: string | null;
  campuses: Campus[];
  editingDepot: StudioRestZoneAnchor | null;
  form: DepotFormData;
  setForm: React.Dispatch<React.SetStateAction<DepotFormData>>;
  onSubmit: (e: React.FormEvent) => void;
  isSaving: boolean;
  getMapCenter: () => { lat: number; lng: number } | undefined | null;
}

/** Overnight depots (rest zones): list, add, edit, delete. Dialog: bottom sheet on phones, centred card on larger screens. */
export function TransitStudioDepotManager(p: TransitStudioDepotManagerProps) {
  const set = <K extends keyof DepotFormData>(key: K, value: DepotFormData[K]) => p.setForm((prev) => ({ ...prev, [key]: value }));
  return (
    <Sheet open={p.open} onClose={p.onClose} title="Overnight depots" className="sm:max-w-xl">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">Where buses park overnight. Each corridor ends at one depot.</p>
        <Segmented
          label="Depot manager"
          value={p.tab}
          onChange={(v) => (v === "LIST" ? p.onShowList() : p.onOpenCreate())}
          options={[
            { value: "LIST", label: `Depots (${p.depotList.length})` },
            { value: "FORM", label: p.editingDepot ? "Edit depot" : "Add depot" },
          ]}
        />

        {p.tab === "LIST" ? (
          p.depotList.length === 0 ? (
            <EmptyState icon={<Truck className="w-6 h-6" />} title="No depots yet" action={<Button onClick={p.onOpenCreate}>Add depot</Button>}>
              Add the place where buses park overnight.
            </EmptyState>
          ) : (
            <ul className="space-y-2">
              {p.depotList.map((depot) => {
                const isSelected = p.selectedRestZoneId === depot.id;
                return (
                  <li
                    key={depot.id}
                    className={cn("p-3 rounded-xl border min-w-0", isSelected ? "border-primary ring-1 ring-primary bg-brand-50 dark:bg-brand-950" : "border-border bg-card")}
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-foreground break-words">{depot.name}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <Badge tone="brand">{depot.code}</Badge>
                          {depot.campusId && (
                            <Badge tone="neutral">
                              {p.campuses.find((c) => c.id === depot.campusId)?.name || depot.campusId}
                            </Badge>
                          )}
                          {isSelected && (
                            <Badge tone="success">
                              <Check aria-hidden className="w-3 h-3" /> In use
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{depot.landmark || "No landmark"}</p>
                        <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                          Holds: {depot.fleetCapacity ? `${depot.fleetCapacity} buses` : "Not set"} · {Number(depot.latitude).toFixed(4)},{" "}
                          {Number(depot.longitude).toFixed(4)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <IconButton label={`Edit ${depot.name}`} icon={<Pencil className="w-4 h-4" />} onClick={() => p.onOpenEdit(depot)} />
                        <IconButton label={`Delete ${depot.name}`} icon={<Trash2 className="w-4 h-4" />} className="text-danger" onClick={() => p.onDelete(depot)} />
                      </div>
                    </div>
                    {!isSelected && (
                      <Button variant="secondary" block className="mt-2" onClick={() => p.onSelect(depot)}>
                        Use this depot
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )
        ) : (
          <form onSubmit={p.onSubmit} className="space-y-3">
            <Field label="Depot name" required>
              <Input
                type="text"
                required
                autoComplete="off"
                placeholder="e.g. Haldwani Central Bus Depot"
                value={p.form.name}
                onChange={(e) => set("name", e.target.value)}
              />
            </Field>
            <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
              <Field label="Depot code" required>
                <Input type="text" required autoComplete="off" placeholder="e.g. HLD-DEPOT-01" value={p.form.code} onChange={(e) => set("code", e.target.value)} />
              </Field>
              <Field label="Buses it can hold">
                <Input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  placeholder="Not set"
                  value={p.form.fleetCapacity || ""}
                  onChange={(e) => set("fleetCapacity", Number(e.target.value) || 0)}
                />
              </Field>
            </div>
            <Field label="Campus" required>
              {p.campuses.length > 1 ? (
                <Select required value={p.form.campusId} onChange={(e) => set("campusId", e.target.value)}>
                  {p.campuses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  type="text"
                  readOnly
                  value={p.campuses.find((c) => c.id === p.form.campusId)?.name || p.campuses[0]?.name || "Not set"}
                />
              )}
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Latitude">
                <Input type="number" inputMode="decimal" step="any" required value={p.form.latitude} onChange={(e) => set("latitude", Number(e.target.value))} />
              </Field>
              <Field label="Longitude">
                <Input type="number" inputMode="decimal" step="any" required value={p.form.longitude} onChange={(e) => set("longitude", Number(e.target.value))} />
              </Field>
            </div>
            <Button
              variant="secondary"
              block
              onClick={() => {
                const center = p.getMapCenter();
                if (center) p.setForm((prev) => ({ ...prev, latitude: center.lat, longitude: center.lng }));
              }}
            >
              <Crosshair aria-hidden className="w-4 h-4" /> Use map centre
            </Button>
            <Field label="Landmark and facilities">
              <Input
                type="text"
                autoComplete="off"
                placeholder="e.g. Near the main bus terminal"
                value={p.form.landmark}
                onChange={(e) => set("landmark", e.target.value)}
              />
            </Field>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3 border-t border-border">
              <Button variant="secondary" onClick={p.onShowList}>
                Cancel
              </Button>
              <Button type="submit" loading={p.isSaving}>
                <Check aria-hidden className="w-4 h-4" />
                {p.isSaving ? "Saving…" : p.editingDepot ? "Save depot" : "Add depot"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Sheet>
  );
}

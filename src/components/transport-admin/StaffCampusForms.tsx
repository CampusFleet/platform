"use client";

import React from "react";
import { Check, MapPin, Search } from "lucide-react";
import type { Campus, Stop, TransitZone } from "@/lib/types";
import { Badge, Button, EmptyState, Field, Input, Select, Sheet, Textarea, cn } from "@/components/ui";

export interface CampusFormState {
  name: string;
  code: string;
  address: string;
  landmark: string;
  city: string;
  latitude: number;
  longitude: number;
  geofenceRadiusMeters: number;
  fleetCapacity: number;
  parkingBays: number;
  contactPhone: string;
  contactEmail: string;
  isActive: boolean;
}

export interface ZoneFormState {
  code: string;
  name: string;
  semesterFee: number;
  /** Rupees as typed; "" = not set (pay per trip not offered in this zone). */
  perTripFareRupees: string;
  installmentsAllowed: number;
  corridorDescription: string;
  isActive: boolean;
  assignedStopIds: string[];
}

function Check2({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex items-center gap-3 min-h-11 cursor-pointer text-sm text-foreground">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="w-5 h-5 rounded accent-primary shrink-0" />
      <span>{children}</span>
    </label>
  );
}

export function StaffCampusFormSheet({
  open,
  editingCampus,
  campusForm,
  setCampusForm,
  isSaving,
  onSubmit,
  onClose,
}: {
  open: boolean;
  editingCampus: Campus | null;
  campusForm: CampusFormState;
  setCampusForm: (f: CampusFormState) => void;
  isSaving: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}) {
  const formId = "staff-campus-form";
  const set = <K extends keyof CampusFormState>(k: K, v: CampusFormState[K]) => setCampusForm({ ...campusForm, [k]: v });
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={editingCampus ? `Edit campus (${editingCampus.code})` : "Add a campus"}
      className="sm:max-w-2xl"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={isSaving}>
            {isSaving ? "Saving…" : editingCampus ? "Save changes" : "Add campus"}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4">
        <p className="text-sm text-muted-foreground">Branch details, depot bays and map location.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Campus name" required>
            <Input type="text" required autoComplete="organization" placeholder="Graphic Era University, Dehradun" value={campusForm.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Campus code (unique)" required>
            <Input
              type="text"
              required
              autoComplete="off"
              autoCapitalize="characters"
              placeholder="GEU-DDN"
              value={campusForm.code}
              onChange={(e) => set("code", e.target.value.toUpperCase())}
              className="font-mono"
            />
          </Field>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="City / region" required>
            <Input type="text" required autoComplete="address-level2" placeholder="Dehradun" value={campusForm.city} onChange={(e) => set("city", e.target.value)} />
          </Field>
          <Field label="Main gate / depot landmark">
            <Input type="text" autoComplete="off" placeholder="Bell Road main gate" value={campusForm.landmark} onChange={(e) => set("landmark", e.target.value)} />
          </Field>
        </div>
        <Field label="Address">
          <Input type="text" autoComplete="street-address" placeholder="566/6, Bell Road, Clement Town, Dehradun 248002" value={campusForm.address} onChange={(e) => set("address", e.target.value)} />
        </Field>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Field label="Latitude" required>
            <Input type="number" inputMode="decimal" step="0.000001" required value={campusForm.latitude} onChange={(e) => set("latitude", Number(e.target.value))} className="font-mono" />
          </Field>
          <Field label="Longitude" required>
            <Input type="number" inputMode="decimal" step="0.000001" required value={campusForm.longitude} onChange={(e) => set("longitude", Number(e.target.value))} className="font-mono" />
          </Field>
          <Field label="Depot bays">
            <Input type="number" inputMode="numeric" min={1} value={campusForm.parkingBays} onChange={(e) => set("parkingBays", Number(e.target.value))} />
          </Field>
          <Field label="Geofence (m)">
            <Input type="number" inputMode="numeric" min={20} value={campusForm.geofenceRadiusMeters} onChange={(e) => set("geofenceRadiusMeters", Number(e.target.value))} />
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Transport desk phone">
            <Input type="tel" inputMode="tel" autoComplete="tel" value={campusForm.contactPhone} onChange={(e) => set("contactPhone", e.target.value)} placeholder="+91 8057999901" />
          </Field>
          <Field label="Contact email">
            <Input type="email" autoComplete="email" value={campusForm.contactEmail} onChange={(e) => set("contactEmail", e.target.value)} placeholder="transport@geu.ac.in" />
          </Field>
        </div>

        <div className="flex flex-wrap gap-x-6 pt-2 border-t border-border">
          <Check2 checked={campusForm.isActive} onChange={(v) => set("isActive", v)}>
            Campus is active
          </Check2>
        </div>
      </form>
    </Sheet>
  );
}

export function StaffZoneFormSheet({
  open,
  editingZone,
  zoneForm,
  setZoneForm,
  activeCampus,
  activeCampusStops,
  stopFilterSearch,
  setStopFilterSearch,
  onToggleStop,
  onSelectAllStops,
  isSaving,
  onSubmit,
  onClose,
}: {
  open: boolean;
  editingZone: TransitZone | null;
  zoneForm: ZoneFormState;
  setZoneForm: (f: ZoneFormState) => void;
  activeCampus?: Campus;
  activeCampusStops: Stop[];
  stopFilterSearch: string;
  setStopFilterSearch: (v: string) => void;
  onToggleStop: (stopId: string) => void;
  onSelectAllStops: (select: boolean) => void;
  isSaving: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}) {
  const formId = "staff-zone-form";
  const visibleStops = activeCampusStops.filter((s) => {
    if (!stopFilterSearch.trim()) return true;
    const q = stopFilterSearch.toLowerCase();
    return s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q) || (s.landmark && s.landmark.toLowerCase().includes(q));
  });
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={editingZone ? `Edit zone (${zoneForm.code})` : "Add a fare zone"}
      className="sm:max-w-2xl"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={isSaving}>
            {isSaving ? "Saving…" : editingZone ? "Save zone" : "Create zone"}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4">
        <p className="text-sm text-muted-foreground">
          For <span className="font-semibold text-foreground">{activeCampus?.name || "your campus"}</span> only.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Zone code" required>
            <Input
              type="text"
              required
              autoComplete="off"
              autoCapitalize="characters"
              placeholder="ZONE_A"
              value={zoneForm.code}
              onChange={(e) => setZoneForm({ ...zoneForm, code: e.target.value.toUpperCase() })}
              className="font-mono"
            />
          </Field>
          <Field label="Semester pass price (₹)" required>
            <Input
              type="number"
              inputMode="numeric"
              required
              min={0}
              step={500}
              value={zoneForm.semesterFee}
              onChange={(e) => setZoneForm({ ...zoneForm, semesterFee: Number(e.target.value) })}
              className="tabular-nums"
            />
          </Field>
        </div>
        <Field label="Per-trip fare (₹)" hint="One ride, one direction, from any stop in this zone. Leave empty: pay per trip is not offered in this zone.">
          <Input
            type="number"
            min={0}
            max={10000}
            step="any"
            inputMode="decimal"
            placeholder="Not set"
            value={zoneForm.perTripFareRupees}
            onChange={(e) => setZoneForm({ ...zoneForm, perTripFareRupees: e.target.value })}
            className="tabular-nums"
          />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Zone name" required>
            <Input
              type="text"
              required
              autoComplete="off"
              placeholder="Zone A: Clock Tower and Rajpur Road"
              value={zoneForm.name}
              onChange={(e) => setZoneForm({ ...zoneForm, name: e.target.value })}
            />
          </Field>
          <Field label="Installments allowed">
            <Select value={zoneForm.installmentsAllowed} onChange={(e) => setZoneForm({ ...zoneForm, installmentsAllowed: Number(e.target.value) })}>
              <option value={1}>1 (full payment upfront)</option>
              <option value={2}>2 (50% split)</option>
              <option value={3}>3 (standard split)</option>
              <option value={4}>4 (flexible monthly)</option>
            </Select>
          </Field>
        </div>

        <fieldset className="pt-3 border-t border-border space-y-2 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div className="min-w-0">
              <legend className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <MapPin aria-hidden className="w-4 h-4 text-primary" />
                Stops in this zone ({zoneForm.assignedStopIds.length} selected)
              </legend>
              <p className="text-xs text-muted-foreground">Pick stops registered for {activeCampus?.name || "this campus"}.</p>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" className="h-11 sm:h-9" onClick={() => onSelectAllStops(true)}>
                Select all
              </Button>
              <Button size="sm" variant="ghost" className="h-11 sm:h-9" onClick={() => onSelectAllStops(false)}>
                Clear
              </Button>
            </div>
          </div>

          <Field label="Search stops">
            <div className="relative">
              <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                type="search"
                autoComplete="off"
                placeholder={`Search ${activeCampusStops.length} stops`}
                value={stopFilterSearch}
                onChange={(e) => setStopFilterSearch(e.target.value)}
                className="pl-9"
              />
            </div>
          </Field>

          <div className="max-h-60 overflow-y-auto border border-border rounded-xl p-1 bg-subtle">
            {activeCampusStops.length === 0 ? (
              <EmptyState title="No stops for this campus">Create stops in the route builder first.</EmptyState>
            ) : (
              <ul className="divide-y divide-border">
                {visibleStops.map((s) => {
                  const isChecked = zoneForm.assignedStopIds.includes(s.id);
                  const isOtherZone = s.zoneCode && s.zoneCode !== zoneForm.code;
                  return (
                    <li key={s.id}>
                      <label
                        className={cn(
                          "min-h-11 p-2.5 rounded-lg flex items-center justify-between gap-3 cursor-pointer transition-colors",
                          isChecked ? "bg-brand-50 dark:bg-brand-950/60" : "hover:bg-card"
                        )}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <input type="checkbox" checked={isChecked} onChange={() => onToggleStop(s.id)} className="w-5 h-5 rounded accent-primary shrink-0" />
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-foreground truncate">
                              {s.name} <span className="text-xs font-mono text-muted-foreground">({s.code})</span>
                            </span>
                            {s.landmark && <span className="block text-xs text-muted-foreground truncate">{s.landmark}</span>}
                          </span>
                        </span>
                        {isChecked ? (
                          <Badge tone="blue">
                            <Check aria-hidden className="w-3.5 h-3.5" />
                            Selected
                          </Badge>
                        ) : isOtherZone ? (
                          <Badge>In {s.zoneCode}</Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">Unassigned</span>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </fieldset>

        <Field label="Corridor description">
          <Textarea
            rows={2}
            value={zoneForm.corridorDescription}
            onChange={(e) => setZoneForm({ ...zoneForm, corridorDescription: e.target.value })}
            placeholder="Clock Tower, Dilaram Chowk, Jakhan, Rajpur Road"
          />
        </Field>

        <Check2 checked={zoneForm.isActive} onChange={(v) => setZoneForm({ ...zoneForm, isActive: v })}>
          Zone is active and can be used for student passes
        </Check2>
      </form>
    </Sheet>
  );
}

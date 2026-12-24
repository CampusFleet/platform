"use client";

import React from "react";
import { Search } from "lucide-react";
import type { Campus, Stop } from "@/lib/types";
import { Badge, Button, Field, Input, Select, Sheet, Textarea, cn } from "@/components/ui";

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

export function ZoneFormSheet({
  open,
  onClose,
  isEditing,
  zoneForm,
  setZoneForm,
  currentCampus,
  campusStops,
  stopFilterSearch,
  setStopFilterSearch,
  onToggleStop,
  onSelectAll,
  onSubmit,
  isSaving,
}: {
  open: boolean;
  onClose: () => void;
  isEditing: boolean;
  zoneForm: ZoneFormState;
  setZoneForm: (f: ZoneFormState) => void;
  currentCampus?: Campus;
  campusStops: Stop[];
  stopFilterSearch: string;
  setStopFilterSearch: (q: string) => void;
  onToggleStop: (id: string) => void;
  onSelectAll: (select: boolean) => void;
  onSubmit: (e: React.FormEvent) => void;
  isSaving: boolean;
}) {
  const visibleStops = campusStops.filter((s) => {
    if (!stopFilterSearch.trim()) return true;
    const q = stopFilterSearch.toLowerCase();
    return s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q) || (s.landmark && s.landmark.toLowerCase().includes(q));
  });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={isEditing ? `Edit zone ${zoneForm.code}` : "New zone"}
      className="sm:max-w-2xl"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="zone-form" loading={isSaving}>
            {isEditing ? "Save zone" : "Create zone"}
          </Button>
        </div>
      }
    >
      <form id="zone-form" onSubmit={onSubmit} className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Campus: <span className="font-medium text-foreground">{currentCampus?.name || "Not set"}</span>
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Zone code" required hint="Printed on passes.">
            <Input
              type="text"
              required
              autoComplete="off"
              placeholder="ZONE_A"
              value={zoneForm.code}
              onChange={(e) => setZoneForm({ ...zoneForm, code: e.target.value.toUpperCase() })}
              className="font-mono uppercase"
            />
          </Field>
          <Field label="Semester fee (₹)" required hint="What each student in this zone pays.">
            <Input
              type="number"
              required
              min={0}
              step={500}
              inputMode="numeric"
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
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
          <Field label="Instalments allowed">
            <Select
              value={String(zoneForm.installmentsAllowed)}
              onChange={(e) => setZoneForm({ ...zoneForm, installmentsAllowed: Number(e.target.value) })}
            >
              <option value="1">1 (full payment)</option>
              <option value="2">2 (50% each)</option>
              <option value="3">3</option>
              <option value="4">4</option>
            </Select>
          </Field>
        </div>

        <fieldset className="pt-3 border-t border-border space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <legend className="text-sm font-semibold text-foreground">
                Stops in this zone ({zoneForm.assignedStopIds.length} selected)
              </legend>
              <p className="text-xs text-muted-foreground">Pick stops from {currentCampus?.name || "this campus"}.</p>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" className="text-primary" onClick={() => onSelectAll(true)}>Select all</Button>
              <Button size="sm" variant="ghost" onClick={() => onSelectAll(false)}>Clear</Button>
            </div>
          </div>

          <Field label="Search stops">
            <div className="relative">
              <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                type="search"
                autoComplete="off"
                placeholder={`${campusStops.length} stops`}
                value={stopFilterSearch}
                onChange={(e) => setStopFilterSearch(e.target.value)}
                className="pl-9"
              />
            </div>
          </Field>

          <div className="max-h-56 overflow-y-auto border border-border rounded-xl p-1">
            {campusStops.length === 0 ? (
              <p className="p-4 text-center text-sm text-muted-foreground">
                No stops for {currentCampus?.name || "this campus"} yet. Create stops in the route builder first.
              </p>
            ) : visibleStops.length === 0 ? (
              <p className="p-4 text-center text-sm text-muted-foreground">No stops match your search.</p>
            ) : (
              <ul className="divide-y divide-border">
                {visibleStops.map((s) => {
                  const isChecked = zoneForm.assignedStopIds.includes(s.id);
                  const isOtherZone = s.zoneCode && s.zoneCode !== zoneForm.code;
                  return (
                    <li key={s.id}>
                      <label
                        className={cn(
                          "min-h-11 px-2.5 py-2 rounded-lg flex items-center justify-between gap-3 cursor-pointer",
                          isChecked ? "bg-brand-50 dark:bg-brand-950/40" : "hover:bg-subtle"
                        )}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => onToggleStop(s.id)}
                            className="w-5 h-5 shrink-0 rounded accent-primary"
                          />
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-foreground truncate">
                              {s.name} <span className="text-xs font-mono text-muted-foreground">({s.code})</span>
                            </span>
                            {s.landmark && <span className="block text-xs text-muted-foreground truncate">{s.landmark}</span>}
                          </span>
                        </span>
                        {isChecked ? (
                          <Badge tone="blue">Selected</Badge>
                        ) : isOtherZone ? (
                          <Badge>In {s.zoneCode}</Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground shrink-0">No zone</span>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </fieldset>

        <Field label="Corridor description" hint="Filled from the selected stops; you can edit it.">
          <Textarea
            rows={2}
            value={zoneForm.corridorDescription}
            onChange={(e) => setZoneForm({ ...zoneForm, corridorDescription: e.target.value })}
            placeholder="Clock Tower, Dilaram Chowk, Jakhan, Rajpur Road"
          />
        </Field>

        <label className="flex items-center gap-3 min-h-11 p-3 rounded-xl bg-subtle cursor-pointer">
          <input
            type="checkbox"
            checked={zoneForm.isActive}
            onChange={(e) => setZoneForm({ ...zoneForm, isActive: e.target.checked })}
            className="w-5 h-5 rounded accent-primary"
          />
          <span className="text-sm text-foreground">Active: students can pay for this zone</span>
        </label>
      </form>
    </Sheet>
  );
}

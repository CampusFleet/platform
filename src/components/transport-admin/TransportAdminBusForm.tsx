"use client";

import React from "react";
import { Bus, VehicleStatus } from "@/lib/types";
import { Button, Field, Input, Select, Sheet, cn } from "@/components/ui";
import { seatMapCells, seatsFromMap, type SeatMap } from "@/lib/seat-map";
import { parseSeatLayout } from "@/lib/utils";
import { SeatMapGrid } from "./SeatMapGrid";

export interface BusFormData {
  busNumber: number;
  registrationNo: string;
  model: string;
  capacity: number;
  seatLayout: string;
  totalRows?: number;
  status: VehicleStatus;
  gpsDeviceId: string;
  insuranceExpiry: string;
  maintenanceDueDate: string;
}

const PRESETS = [
  { label: "2+2 standard", l: 2, r: 2 },
  { label: "3+2 high capacity", l: 3, r: 2 },
  { label: "2+3 high capacity", l: 2, r: 3 },
  { label: "1+2 shuttle", l: 1, r: 2 },
  { label: "3+3 wide body", l: 3, r: 3 },
];

/** Add / edit bus sheet with the bus's real seat map. Pure presentation: all state lives in TransportAdminBusesView. */
export function TransportAdminBusForm({
  open,
  editingBus,
  formData,
  setFormData,
  seatMap,
  setSeatMap,
  teacherSeats = 0,
  saving,
  onSubmit,
  onCancel,
}: {
  open: boolean;
  editingBus: Bus | null;
  formData: BusFormData;
  setFormData: (d: BusFormData) => void;
  seatMap: SeatMap;
  setSeatMap: (m: SeatMap) => void;
  /** Bus's teacher seat count (first N seats are kept for teachers). */
  teacherSeats?: number;
  saving?: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
}) {
  const formId = "transport-admin-bus-form";
  const { left, right } = parseSeatLayout(seatMap.layout);
  const seatCount = seatsFromMap(seatMap).length;
  // Changing the template keeps only removed seats that still exist in it.
  const change = (patch: Partial<SeatMap>) => {
    const next = { ...seatMap, ...patch };
    if (next.rows < 2) next.backBench = false;
    const valid = new Set(seatMapCells({ ...next, removed: [] }).map((c) => c.code));
    setSeatMap({ ...next, removed: next.removed.filter((x) => valid.has(x)) });
  };
  return (
    <Sheet
      open={open}
      onClose={onCancel}
      title={editingBus ? `Edit bus ${editingBus.busNumber}` : "Add a bus"}
      className="sm:max-w-lg"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={saving} disabled={seatCount === 0}>
            {editingBus ? "Save changes" : "Add bus"}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4">
        <Field label="Bus number" required>
          <Input
            type="number"
            inputMode="numeric"
            required
            placeholder="44"
            value={formData.busNumber > 0 ? formData.busNumber : ""}
            onChange={(e) => setFormData({ ...formData, busNumber: e.target.value ? Number(e.target.value) : -1 })}
          />
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Registration number" required>
            <Input
              type="text"
              required
              autoComplete="off"
              autoCapitalize="characters"
              placeholder="DL-01-AX-4821"
              value={formData.registrationNo}
              onChange={(e) => setFormData({ ...formData, registrationNo: e.target.value })}
              className="font-mono"
            />
          </Field>
          <Field label="GPS device IMEI / ID" required>
            <Input
              type="text"
              required
              autoComplete="off"
              placeholder="GPS-TRK-901"
              value={formData.gpsDeviceId}
              onChange={(e) => setFormData({ ...formData, gpsDeviceId: e.target.value })}
              className="font-mono"
            />
          </Field>
        </div>

        <fieldset className="p-3 rounded-xl bg-subtle border border-border space-y-3 min-w-0">
          <legend className="sr-only">Seat map</legend>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-foreground">Seat map</p>
            <span className="text-xs font-medium text-muted-foreground tabular-nums">
              {left}+{right} · {seatMap.rows} rows · {seatCount} seats
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Rows">
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={20}
                value={seatMap.rows}
                onChange={(e) => change({ rows: Math.min(20, Math.max(1, parseInt(e.target.value) || 1)) })}
                className="text-center"
              />
            </Field>
            <Field label="Left seats">
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={4}
                value={left}
                onChange={(e) => change({ layout: `${Math.min(4, Math.max(1, parseInt(e.target.value) || 1))}x${right}` })}
                className="text-center"
              />
            </Field>
            <Field label="Right seats">
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={4}
                value={right}
                onChange={(e) => change({ layout: `${left}x${Math.min(4, Math.max(1, parseInt(e.target.value) || 1))}` })}
                className="text-center"
              />
            </Field>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-foreground">Presets</p>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((preset) => {
                const selected = left === preset.l && right === preset.r;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => change({ layout: `${preset.l}x${preset.r}` })}
                    className={cn(
                      "h-11 sm:h-9 px-3 rounded-xl text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected ? "bg-primary text-primary-foreground" : "bg-card border border-border text-foreground hover:bg-subtle"
                    )}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
          <label className="flex items-start gap-3 min-h-11 py-2 text-sm text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={seatMap.backBench}
              disabled={seatMap.rows < 2}
              onChange={(e) => change({ backBench: e.target.checked })}
              className="mt-0.5 w-5 h-5 rounded accent-primary"
            />
            <span>Back bench (one seat “M” across the aisle in the last row)</span>
          </label>
          <p className="text-xs text-muted-foreground">
            Tap a seat to remove it where the bus has none (door, driver, wheel arch). Tap again to bring it back.
            {teacherSeats > 0 && ` The first ${teacherSeats} seats (cap icon) are kept for teachers.`}
          </p>
          <SeatMapGrid map={seatMap} onChange={setSeatMap} teacherSeats={teacherSeats} label={`${editingBus ? `Bus ${editingBus.busNumber}` : "New bus"} seats, front row first`} />
          <p className="text-sm font-semibold text-foreground tabular-nums">Total seats: {seatCount}</p>
        </fieldset>

        <Field label="Model / make">
          <Input
            type="text"
            autoComplete="off"
            value={formData.model}
            onChange={(e) => setFormData({ ...formData, model: e.target.value })}
          />
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Insurance expiry">
            <Input
              type="date"
              value={formData.insuranceExpiry}
              onChange={(e) => setFormData({ ...formData, insuranceExpiry: e.target.value })}
            />
          </Field>
          <Field label="Status">
            <Select value={formData.status} onChange={(e) => setFormData({ ...formData, status: e.target.value as VehicleStatus })}>
              <option value="ACTIVE">Active (operational)</option>
              <option value="MAINTENANCE">Maintenance (workshop)</option>
              <option value="DECOMMISSIONED">Decommissioned</option>
            </Select>
          </Field>
        </div>
      </form>
    </Sheet>
  );
}

"use client";

import React from "react";
import { Check } from "lucide-react";
import type { Bus, Route, Shift, Staff } from "@/lib/types";
import { Button, Field, Input, Select, Sheet } from "@/components/ui";

export interface NewTripDraft {
  tripDate: string;
  routeId: string;
  busId: number;
  shiftId: string;
  driverId: string;
  conductorId: string;
}

/** Schedule-trip sheet. Pure presentation: state and submit live in TransportAdminTripsView. */
export function TransportAdminTripForm({
  open,
  newTrip,
  setNewTrip,
  routes,
  shifts,
  buses,
  staff,
  isSubmitting,
  onSubmit,
  onClose,
}: {
  open: boolean;
  newTrip: NewTripDraft;
  setNewTrip: React.Dispatch<React.SetStateAction<NewTripDraft>>;
  routes: Route[];
  shifts: Shift[];
  buses: Bus[];
  staff: Staff[];
  isSubmitting: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}) {
  const formId = "transport-admin-trip-form";
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Schedule a trip"
      className="sm:max-w-xl"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={isSubmitting} disabled={!newTrip.routeId || !(newTrip.busId > 0) || !newTrip.shiftId}>
            {!isSubmitting && <Check aria-hidden className="w-4 h-4" />}
            {isSubmitting ? "Scheduling…" : "Schedule trip"}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4">
        <p className="text-sm text-muted-foreground">Pick the date, commuter route, shift and bus for this run.</p>

        <Field label="Date" required>
          <Input type="date" required value={newTrip.tripDate} onChange={(e) => setNewTrip((prev) => ({ ...prev, tripDate: e.target.value }))} />
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Route" required>
            <Select value={newTrip.routeId} onChange={(e) => setNewTrip((prev) => ({ ...prev, routeId: e.target.value }))}>
              <option value="">Choose a route</option>
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Shift" required>
            <Select value={newTrip.shiftId || ""} onChange={(e) => setNewTrip((prev) => ({ ...prev, shiftId: e.target.value }))}>
              <option value="">{shifts.length === 0 ? "No shifts yet" : "Choose a shift"}</option>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.startTime} – {s.endTime})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Bus" required>
            <Select value={newTrip.busId > 0 ? String(newTrip.busId) : ""} onChange={(e) => setNewTrip((prev) => ({ ...prev, busId: e.target.value ? Number(e.target.value) : -1 }))}>
              <option value="">Choose a bus</option>
              {buses.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  Bus {b.busNumber} · {b.capacity} seats ({b.registrationNo}) {b.status !== "ACTIVE" ? `· ${b.status}` : ""}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Driver (optional)">
            <Select value={newTrip.driverId} onChange={(e) => setNewTrip((prev) => ({ ...prev, driverId: e.target.value }))}>
              <option value="">No driver</option>
              {staff
                .filter((s) => s.role === "driver")
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName} ({d.phone})
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Conductor (optional)">
            <Select value={newTrip.conductorId} onChange={(e) => setNewTrip((prev) => ({ ...prev, conductorId: e.target.value }))}>
              <option value="">No conductor</option>
              {staff
                .filter((s) => s.role === "conductor" || s.role === "driver")
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName} ({c.phone})
                  </option>
                ))}
            </Select>
          </Field>
        </div>
      </form>
    </Sheet>
  );
}

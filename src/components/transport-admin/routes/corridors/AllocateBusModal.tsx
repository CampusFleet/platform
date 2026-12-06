"use client";

import React from "react";
import { Button, Field, Select, Sheet } from "@/components/ui";

export function AllocateBusModal({
  isAllocateBusModalOpen,
  setIsAllocateBusModalOpen,
  activeRoute,
  assignedBuses,
  buses,
  selectedBusToAllocate,
  setSelectedBusToAllocate,
  handleAllocateBus,
}: any) {
  const close = () => setIsAllocateBusModalOpen(false);
  return (
    <Sheet
      open={Boolean(isAllocateBusModalOpen && activeRoute)}
      onClose={close}
      title={activeRoute ? `Allocate a bus to ${activeRoute.name}` : "Allocate a bus"}
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="allocate-bus-to-route-form" disabled={!selectedBusToAllocate}>
            Allocate bus
          </Button>
        </div>
      }
    >
      <form id="allocate-bus-to-route-form" onSubmit={handleAllocateBus} className="space-y-3">
        <p className="text-sm text-muted-foreground">Choose a bus to run on this route.</p>
        <Field label="Bus">
          <Select value={selectedBusToAllocate} onChange={(e) => setSelectedBusToAllocate(e.target.value)}>
            <option value="">Choose a bus</option>
            {buses.map((b: any) => (
              <option key={b.id} value={b.id}>
                Bus {b.busNumber} ({b.registrationNo}) · {b.capacity} seats · {b.status}
              </option>
            ))}
          </Select>
        </Field>
      </form>
    </Sheet>
  );
}

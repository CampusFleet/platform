"use client";

import React from "react";
import { ArrowRight, Bus as BusIcon, Check, Search } from "lucide-react";
import type { Bus } from "@/lib/types";
import { Badge, Button, Field, Input, Sheet, cn } from "@/components/ui";

export function ESP32AssignSheet({
  open,
  deviceId,
  buses,
  selected,
  onSelect,
  search,
  setSearch,
  isSubmitting,
  onConfirm,
  onClose,
}: {
  open: boolean;
  deviceId: string;
  buses: Bus[];
  selected: Bus | null;
  onSelect: (b: Bus) => void;
  search: string;
  setSearch: (v: string) => void;
  isSubmitting: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Assign reader to a bus"
      className="sm:max-w-lg"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={onConfirm} loading={isSubmitting} disabled={!selected}>
            {!isSubmitting && <Check aria-hidden className="w-4 h-4" />}
            Assign to bus
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Reader: <span className="font-mono text-foreground">{deviceId}</span>
        </p>
        <Field label="Search buses">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input type="search" autoComplete="off" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Bus number, registration, model" className="pl-9" />
          </div>
        </Field>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-foreground">Choose a bus ({buses.length})</p>
          <ul className="max-h-64 overflow-y-auto space-y-1.5 border border-border rounded-xl p-1.5">
            {buses.map((b) => {
              const isSelected = selected?.id === b.id;
              const alreadyHasReader = b.rfidDeviceId && b.rfidDeviceId !== deviceId;
              return (
                <li key={b.id}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onSelect(b)}
                    className={cn(
                      "w-full min-h-11 p-3 rounded-lg border flex items-center justify-between gap-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isSelected ? "bg-brand-50 dark:bg-brand-950/60 border-primary" : "bg-card border-border hover:bg-subtle"
                    )}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <BusIcon aria-hidden className="w-5 h-5 text-primary shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-foreground">Bus {b.busNumber}</span>
                        <span className="block text-xs text-muted-foreground truncate">
                          {b.registrationNo} · {b.capacity} seats{b.model ? ` (${b.model})` : ""}
                        </span>
                      </span>
                    </span>
                    {alreadyHasReader ? (
                      <Badge tone="amber">Replaces {b.rfidDeviceId}</Badge>
                    ) : isSelected ? (
                      <Badge tone="blue">
                        <Check aria-hidden className="w-3.5 h-3.5" /> Selected
                      </Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">Available</span>
                    )}
                  </button>
                </li>
              );
            })}
            {buses.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">No buses match.</li>}
          </ul>
        </div>
      </div>
    </Sheet>
  );
}

export function ESP32ManualSheet({
  open,
  value,
  setValue,
  onNext,
  onClose,
}: {
  open: boolean;
  value: string;
  setValue: (v: string) => void;
  onNext: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Enter reader ID"
      className="sm:max-w-sm"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="esp32-manual-form">
            Next: choose bus
            <ArrowRight aria-hidden className="w-4 h-4" />
          </Button>
        </div>
      }
    >
      <form
        id="esp32-manual-form"
        onSubmit={(e) => {
          e.preventDefault();
          onNext();
        }}
      >
        <Field label="MAC address or device ID">
          <Input
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="24:6F:28:AB:12:CD"
            className="font-mono"
            autoFocus
          />
        </Field>
      </form>
    </Sheet>
  );
}

"use client";

import React from "react";
import { Check } from "lucide-react";
import { Segmented, cn } from "@/components/ui";

export type CampusBus = { id: number; busNumber: string; readerInstalled?: boolean; displayInstalled?: boolean };

/**
 * "All buses" / "Only these buses" + bus chips, used by Transit settings for checks that can run on some buses only
 * (Face ID pilot `faceIdBusIds`, RFID card `rfidBusIds`, ESP32 door display `dynamicQrBusIds`). Empty list = every bus.
 * `canPick` (RFID, door display): buses without an installed device are greyed with "No device installed" and cannot be
 * picked; one already picked can still be removed.
 */
export function BusScopePicker({
  label,
  groupLabel,
  some,
  onModeChange,
  buses,
  selected,
  onToggle,
  readOnly,
  error,
  hint,
  canPick,
}: {
  label: string;
  groupLabel: string;
  some: boolean;
  onModeChange: (mode: "all" | "some") => void;
  buses: CampusBus[];
  selected: number[];
  onToggle: (busId: number) => void;
  readOnly: boolean;
  error: string | null;
  hint: string;
  canPick?: (bus: CampusBus) => boolean;
}) {
  return (
    <div className="space-y-3">
      <Segmented<"all" | "some">
        label={label}
        value={some ? "some" : "all"}
        onChange={(v) => {
          if (!readOnly) onModeChange(v);
        }}
        options={[
          { value: "all", label: "All buses" },
          { value: "some", label: "Only these buses" },
        ]}
      />
      {some && (
        <>
          {buses.length ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label={groupLabel}>
              {buses.map((bus) => {
                const picked = selected.includes(bus.id);
                const missing = canPick ? !canPick(bus) : false;
                return (
                  <button
                    key={bus.id}
                    type="button"
                    aria-pressed={picked}
                    disabled={readOnly || (missing && !picked)}
                    onClick={() => onToggle(bus.id)}
                    className={cn(
                      "inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                      picked ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:bg-subtle"
                    )}
                  >
                    {picked && <Check aria-hidden className="w-4 h-4" />}
                    Bus {bus.busNumber}
                    {missing && <span className="text-xs font-normal">· No device installed</span>}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">This campus has no buses yet.</p>
          )}
          {error ? (
            <p role="alert" className="text-xs font-medium text-danger">
              {error}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">{hint}</p>
          )}
        </>
      )}
    </div>
  );
}

/** Toggle one bus in a sorted id list. */
export const toggleBusId = (ids: number[], busId: number) => (ids.includes(busId) ? ids.filter((id) => id !== busId) : [...ids, busId].sort((x, y) => x - y));

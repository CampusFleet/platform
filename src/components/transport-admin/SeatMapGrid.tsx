"use client";
import React, { useMemo } from "react";
import { DoorOpen, GraduationCap } from "lucide-react";
import { seatMapCells, seatsFromMap, type SeatMap } from "@/lib/seat-map";
import { parseSeatLayout } from "@/lib/utils";
import { cn } from "@/components/ui";
/**
 * The bus seen from above, front row first: tap a seat to remove it (door, driver, wheel arch) or bring it
 * back. The first `teacherSeats` real seats are marked: the seating engine keeps them for teachers.
 */
export function SeatMapGrid({ map, onChange, teacherSeats = 0, disabled, label }: { map: SeatMap; onChange: (m: SeatMap) => void; teacherSeats?: number; disabled?: boolean; label: string }) {
  const cells = useMemo(() => seatMapCells(map), [map]);
  const teacher = useMemo(() => new Set(seatsFromMap(map).slice(0, teacherSeats)), [map, teacherSeats]);
  const { left, right } = parseSeatLayout(map.layout);
  const gridCols = left + 1 + right;
  const toggle = (code: string) => onChange({ ...map, removed: map.removed.includes(code) ? map.removed.filter((s) => s !== code) : [...map.removed, code] });
  return (
    <div className="rounded-2xl border border-border p-3 bg-card">
      <div className="flex items-center justify-between text-xs text-muted-foreground mb-2">
        <span>Front (driver)</span>
        <span className="inline-flex items-center gap-1">
          Door side <DoorOpen aria-hidden className="w-4 h-4" />
        </span>
      </div>
      <div className="space-y-1.5" role="grid" aria-label={label}>
        {Array.from({ length: map.rows }, (_, i) => i + 1).map((r) => (
          <div key={r} role="row" className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}>
            {Array.from({ length: gridCols }, (_, col) => {
              const c = cells.find((x) => x.row === r && x.col === col);
              if (!c) return <div key={col} role="gridcell" aria-hidden className="min-h-11" />;
              const isTeacher = c.exists && teacher.has(c.code);
              return (
                <button
                  key={c.code}
                  role="gridcell"
                  type="button"
                  disabled={disabled}
                  onClick={() => toggle(c.code)}
                  aria-pressed={c.exists}
                  aria-label={`Seat ${c.code}: ${c.exists ? (isTeacher ? "kept for teachers" : "seat") : "no seat"}`}
                  className={cn(
                    "min-h-11 min-w-0 rounded-xl border text-xs font-semibold tabular-nums inline-flex items-center justify-center gap-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
                    !c.exists
                      ? "border-dashed border-border text-muted-foreground/60 bg-transparent line-through"
                      : isTeacher
                        ? "bg-info-soft border-info/30 text-info"
                        : "bg-subtle border-border text-foreground hover:border-primary"
                  )}
                >
                  {isTeacher && <GraduationCap aria-hidden className="w-3.5 h-3.5 shrink-0" />}
                  {c.code}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

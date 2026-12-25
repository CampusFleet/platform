"use client";

import React from "react";
import { AlertTriangle, Building2, Check, Home } from "lucide-react";
import type { Shift, ShiftDirection, ShiftType } from "@/lib/types";
import { Button, Field, Input, Sheet, cn } from "@/components/ui";
import { CUTOFF_WARNING, cutoffAdvice, cutoffHint } from "@/lib/shifts/cutoff-advice";

const SHIFT_TYPES: ShiftType[] = ["MORNING", "AFTERNOON", "EVENING", "NIGHT"];

const TIME_PRESETS: Record<ShiftDirection, string[]> = {
  HOME_TO_CAMPUS: ["06:45", "07:00", "07:20", "07:45", "08:15", "09:00"],
  CAMPUS_TO_HOME: ["13:30", "15:00", "16:15", "17:00", "17:45", "18:30"],
};

const DIRECTIONS = [
  { id: "HOME_TO_CAMPUS", label: "Home → Campus", icon: Home, desc: "Incoming pick-up" },
  { id: "CAMPUS_TO_HOME", label: "Campus → Home", icon: Building2, desc: "Outgoing return" },
] as const;

const chip = (selected: boolean) =>
  cn(
    "h-11 sm:h-9 px-3 rounded-xl text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    selected ? "bg-primary text-primary-foreground" : "bg-card border border-border text-foreground hover:bg-subtle"
  );

type SetShift = React.Dispatch<React.SetStateAction<Partial<Shift> | null>>;
type Advice = { recommendedMin: number | null; longestDriveMin: number | null };
/**
 * Depot drive advice for the outgoing chart cutoff (GET /api/transport-admin/shifts/cutoff-advice). Null while
 * loading, on errors, or when the campus has no depots: the form then shows only the usual hint.
 */
function useCutoffAdvice(open: boolean, shiftId: string | undefined, outgoing: boolean): Advice | null {
  const [advice, setAdvice] = React.useState<Advice | null>(null);
  React.useEffect(() => {
    if (!open || !outgoing) return;
    let live = true;
    fetch(`/api/transport-admin/shifts/cutoff-advice${shiftId ? `?shiftId=${encodeURIComponent(shiftId)}` : ""}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => live && d?.success && setAdvice({ recommendedMin: d.recommendedMin ?? null, longestDriveMin: d.longestDriveMin ?? null }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, shiftId, outgoing]);
  return outgoing ? advice : null;
}

/** Create / edit shift sheet. Pure presentation: state lives in TransportAdminShiftsView. */
export function TransportAdminShiftForm({
  open,
  editingShift,
  setEditingShift,
  isSaving,
  onSubmit,
  onCancel,
}: {
  open: boolean;
  editingShift: Partial<Shift> | null;
  setEditingShift: SetShift;
  isSaving: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
}) {
  const formId = "transport-admin-shift-form";
  const advice = useCutoffAdvice(open, editingShift?.id, editingShift?.direction === "CAMPUS_TO_HOME");
  const cutoff = Number(editingShift?.bookingCutoffMins ?? 30);
  const hasAdvice = advice?.recommendedMin != null && advice.longestDriveMin != null;
  const lowCutoff = hasAdvice && cutoffAdvice(cutoff, advice!.recommendedMin) === "warn";
  return (
    <Sheet
      open={open && editingShift != null}
      onClose={onCancel}
      title={editingShift?.id ? `Edit shift: ${editingShift.name}` : "Create shift"}
      className="sm:max-w-2xl"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={isSaving} disabled={!editingShift?.name}>
            {!isSaving && <Check aria-hidden className="w-4 h-4" />}
            {isSaving ? "Saving…" : editingShift?.id ? "Save changes" : "Create shift"}
          </Button>
        </div>
      }
    >
      {editingShift && (
        <form id={formId} onSubmit={onSubmit} className="space-y-5">
          <p className="text-sm text-muted-foreground">Set the departure window and when bookings close.</p>

          <Field label="Shift name" required>
            <Input
              type="text"
              required
              autoComplete="off"
              placeholder="Incoming pick-up"
              value={editingShift.name || ""}
              onChange={(e) => setEditingShift((prev) => ({ ...(prev || {}), name: e.target.value }))}
            />
          </Field>

          <fieldset className="space-y-1.5 min-w-0">
            <legend className="text-xs font-medium text-foreground mb-1.5">
              Direction<span className="text-danger" aria-hidden> *</span>
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {DIRECTIONS.map((item) => {
                const Icon = item.icon;
                const isSelected = editingShift.direction === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() =>
                      setEditingShift((prev) => ({
                        ...(prev || {}),
                        direction: item.id,
                        shiftType: item.id === "HOME_TO_CAMPUS" ? "MORNING" : "EVENING",
                      }))
                    }
                    className={cn(
                      "min-h-11 p-3 rounded-xl border text-left flex flex-col gap-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isSelected ? "bg-brand-50 dark:bg-brand-950/60 border-primary text-foreground" : "bg-card border-border text-foreground hover:bg-subtle"
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-sm font-semibold">
                      <Icon aria-hidden className="w-4 h-4" />
                      {item.label}
                      {isSelected && <Check aria-hidden className="w-4 h-4 ml-auto text-primary" />}
                    </span>
                    <span className="text-xs text-muted-foreground">{item.desc}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="min-w-0">
            <legend className="text-xs font-medium text-foreground mb-1.5">Category</legend>
            <div className="flex flex-wrap gap-2">
              {SHIFT_TYPES.map((type) => (
                <button
                  key={type}
                  type="button"
                  aria-pressed={editingShift.shiftType === type}
                  onClick={() => setEditingShift((prev) => ({ ...(prev || {}), shiftType: type }))}
                  className={chip(editingShift.shiftType === type)}
                >
                  {type.charAt(0) + type.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-foreground">Quick times:</span>
              {TIME_PRESETS[editingShift.direction === "CAMPUS_TO_HOME" ? "CAMPUS_TO_HOME" : "HOME_TO_CAMPUS"].slice(0, 4).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() =>
                    setEditingShift((prev) => ({
                      ...(prev || {}),
                      startTime: preset,
                      endTime: `${(parseInt(preset.split(":")[0]) + 1).toString().padStart(2, "0")}:${preset.split(":")[1]}`,
                    }))
                  }
                  className={cn(chip(false), "font-mono tabular-nums")}
                >
                  {preset}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Start time" required>
                <Input
                  type="time"
                  required
                  value={editingShift.startTime || "07:30"}
                  onChange={(e) => setEditingShift((prev) => ({ ...(prev || {}), startTime: e.target.value }))}
                  className="tabular-nums"
                />
              </Field>
              <Field label="End time" required>
                <Input
                  type="time"
                  required
                  value={editingShift.endTime || "08:45"}
                  onChange={(e) => setEditingShift((prev) => ({ ...(prev || {}), endTime: e.target.value }))}
                  className="tabular-nums"
                />
              </Field>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-subtle border border-border space-y-3">
            <Field
              label="Final boarding chart (minutes before departure)"
              hint="The chart locks this many minutes before departure. Unconfirmed seats (students absent on the morning bus) are released then."
            >
              <Input
                type="number"
                inputMode="numeric"
                min="5"
                max="240"
                value={editingShift.bookingCutoffMins ?? 30}
                onChange={(e) => setEditingShift((prev) => ({ ...(prev || {}), bookingCutoffMins: Number(e.target.value) }))}
                className="max-w-[8rem] tabular-nums"
              />
            </Field>
            {hasAdvice && <p className="text-xs text-muted-foreground">{cutoffHint(advice!.longestDriveMin!, advice!.recommendedMin!)}</p>}
            {lowCutoff && (
              <p role="status" className="flex items-start gap-1.5 text-xs font-medium text-warning">
                <AlertTriangle aria-hidden className="w-4 h-4 shrink-0" />
                <span>{CUTOFF_WARNING}</span>
              </p>
            )}
          </div>
        </form>
      )}
    </Sheet>
  );
}

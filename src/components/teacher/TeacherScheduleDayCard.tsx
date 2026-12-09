"use client";

import React from "react";
import { ArrowDownRight, ArrowUpRight, CheckCircle2, MinusCircle } from "lucide-react";
import { CustomDropdown } from "@/components/common/CustomDropdown";
import { Badge, Button, Field, Input, cn } from "@/components/ui";
import type { ShiftItem } from "./TeacherScheduleShiftView";

export interface DaySchedule {
  incoming_shift_id: string | null;
  outgoing_shift_id: string | null;
  is_today_off: boolean;
  notes: string;
}

type DayField = "incoming_shift_id" | "outgoing_shift_id" | "is_today_off" | "notes";

/** Format "07:15:00" as "7:15 AM". */
export function formatShiftTime(timeStr?: string) {
  if (!timeStr) return "";
  const [hours, minutes] = timeStr.split(":");
  const h = parseInt(hours, 10);
  const m = minutes || "00";
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 || 12;
  return `${h12}:${m} ${ampm}`;
}

const shiftLabel = (s: ShiftItem) => `${s.name} (${formatShiftTime(s.start_time)} – ${formatShiftTime(s.end_time)})`;

/** One weekday of a class timetable: on/off, arrival shift, departure shift and a note. */
export function TeacherScheduleDayCard({
  day,
  data,
  isToday,
  incomingShifts,
  outgoingShifts,
  allShifts,
  onChange,
}: {
  day: { key: string; label: string };
  data: DaySchedule;
  isToday: boolean;
  incomingShifts: ShiftItem[];
  outgoingShifts: ShiftItem[];
  allShifts: ShiftItem[];
  onChange: (field: DayField, value: any) => void;
}) {
  const isOff = data.is_today_off;
  const selectedIncoming = allShifts.find((s) => s.id === data.incoming_shift_id);
  const selectedOutgoing = allShifts.find((s) => s.id === data.outgoing_shift_id);

  return (
    <li
      data-tour="teacher-schedule-day"
      className={cn(
        "p-4 sm:p-5 rounded-2xl border bg-card",
        isToday ? "border-primary ring-1 ring-primary/30" : "border-border",
        isOff && "bg-subtle"
      )}
    >
      <div className="flex flex-col lg:flex-row lg:items-start gap-4">
        <div className="flex items-center justify-between lg:flex-col lg:items-start gap-3 lg:w-48 shrink-0">
          <div className="space-y-1 min-w-0">
            <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
              {day.label}
              {isToday && <Badge tone="blue">Today</Badge>}
            </h3>
            <p className={cn("flex items-center gap-1 text-xs font-medium", isOff ? "text-muted-foreground" : "text-success")}>
              {isOff ? <MinusCircle aria-hidden className="w-4 h-4" /> : <CheckCircle2 aria-hidden className="w-4 h-4" />}
              {isOff ? "Day off" : "Classes on"}
            </p>
          </div>
          <Button data-tour="teacher-schedule-day-off" variant="secondary" aria-pressed={!isOff} onClick={() => onChange("is_today_off", !isOff)}>
            {isOff ? "Turn on" : "Mark day off"}
          </Button>
        </div>

        {!isOff ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 flex-1 min-w-0">
            <div className="space-y-1.5 min-w-0">
              <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <ArrowDownRight aria-hidden className="w-4 h-4 text-success" />
                Bus to campus
              </span>
              <CustomDropdown
                aria-label="Bus to campus"
                value={data.incoming_shift_id || ""}
                onChange={(val) => onChange("incoming_shift_id", val || null)}
                placeholder="Choose a shift"
                options={[{ value: "", label: "No bus to campus" }, ...incomingShifts.map((s) => ({ value: s.id, label: shiftLabel(s) }))]}
              />
              {selectedIncoming && (
                <p className="text-xs text-muted-foreground tabular-nums">
                  Arrives {formatShiftTime(selectedIncoming.start_time)} – {formatShiftTime(selectedIncoming.end_time)}
                </p>
              )}
            </div>

            <div className="space-y-1.5 min-w-0">
              <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <ArrowUpRight aria-hidden className="w-4 h-4 text-primary" />
                Bus home
              </span>
              <CustomDropdown
                aria-label="Bus home"
                value={data.outgoing_shift_id || ""}
                onChange={(val) => onChange("outgoing_shift_id", val || null)}
                placeholder="Choose a shift"
                options={[{ value: "", label: "No bus home" }, ...outgoingShifts.map((s) => ({ value: s.id, label: shiftLabel(s) }))]}
              />
              {selectedOutgoing && (
                <p className="text-xs text-muted-foreground tabular-nums">
                  Leaves {formatShiftTime(selectedOutgoing.start_time)} – {formatShiftTime(selectedOutgoing.end_time)}
                </p>
              )}
            </div>

            <Field label="Note (optional)" className="sm:col-span-2 md:col-span-1">
              <Input
                type="text"
                autoComplete="off"
                value={data.notes || ""}
                onChange={(e) => onChange("notes", e.target.value)}
                placeholder="e.g. Lab day, late finish"
              />
            </Field>
          </div>
        ) : (
          <p className="flex-1 p-3 rounded-xl bg-card border border-border text-sm text-muted-foreground">
            No bus needed on {day.label}. Student passes for this class are off that day.
          </p>
        )}
      </div>
    </li>
  );
}

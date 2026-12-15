"use client";
import React, { useEffect, useState } from "react";
import { CalendarClock, AlertTriangle } from "lucide-react";
import { Alert, Button, Sheet } from "@/components/ui";
import { cn } from "@/components/ui/cn";

/** Today's runs of the shift (from PUT /api/shifts 409 RUNS_TODAY_STARTED). */
export interface StartedCounts {
  started: number;
  waiting: number;
  riders: number;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Asked when a shift's time changes after one of today's runs has left or its final chart is out:
 * apply from tomorrow (default, nothing changes today) or change today's runs too (warning, riders told).
 */
export function ShiftChangeTimingSheet({
  open,
  shiftName,
  counts,
  saving,
  onChoose,
  onClose,
}: {
  open: boolean;
  shiftName: string;
  counts: StartedCounts | null;
  saving: boolean;
  onChoose: (applyFrom: "tomorrow" | "now") => void;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<"tomorrow" | "now">("tomorrow");
  useEffect(() => {
    if (open) setChoice("tomorrow");
  }, [open]);
  const c = counts ?? { started: 0, waiting: 0, riders: 0 };

  const option = (value: "tomorrow" | "now", title: string, body: string, Icon: typeof CalendarClock) => (
    <label
      className={cn(
        "flex gap-3 rounded-xl border p-3 cursor-pointer min-h-11 focus-within:ring-2 focus-within:ring-ring",
        choice === value ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-subtle"
      )}
    >
      <input type="radio" name="apply-from" value={value} checked={choice === value} onChange={() => setChoice(value)} className="mt-0.5 w-5 h-5 shrink-0 accent-primary" />
      <span className="min-w-0">
        <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Icon aria-hidden className="w-4 h-4 shrink-0" />
          {title}
        </span>
        <span className="block mt-0.5 text-sm text-muted-foreground">{body}</span>
      </span>
    </label>
  );

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Today's runs have already started"
      className="sm:max-w-lg"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Back to the form
          </Button>
          <Button variant={choice === "now" ? "danger" : "primary"} onClick={() => onChoose(choice)} loading={saving} disabled={saving}>
            {choice === "now" ? "Change today too" : "Apply from tomorrow"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {plural(c.started, "run", "runs")} of {shiftName || "this shift"} already left or had the final boarding chart sent today.
          {c.waiting > 0 ? ` ${plural(c.waiting, "run has", "runs have")} not left yet.` : ""}
        </p>
        <fieldset className="space-y-2">
          <legend className="sr-only">When should the new time apply?</legend>
          {option("tomorrow", "Apply from tomorrow (recommended)", "Today's runs keep the current time. The new time starts with tomorrow's runs, and riders are told then.", CalendarClock)}
          {option("now", "Change today too", "Runs that already left are not changed. Runs still to leave today move to the new time.", AlertTriangle)}
        </fieldset>
        {choice === "now" && (
          <Alert tone="warning" title="Riders may miss the bus">
            {c.riders > 0
              ? `${plural(c.riders, "rider is", "riders are")} booked on today's runs that have not left. They get a notification with the new time, but some may not see it in time.`
              : "No rider is booked on today's runs that have not left, so nobody needs to be told."}
            {" "}The final boarding chart already sent to the crew is not resent. This is recorded in the audit log.
          </Alert>
        )}
      </div>
    </Sheet>
  );
}

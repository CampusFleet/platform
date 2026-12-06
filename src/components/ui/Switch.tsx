"use client";
import React, { useId } from "react";
import { cn } from "./cn";

/** On/off setting (WAI-ARIA switch). The whole row is the 44 px target; the state is also written as a word. */
export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("flex items-center justify-between gap-3 min-h-11 min-w-0", className)}>
      <div className="min-w-0">
        <label htmlFor={id} className="block text-sm font-medium text-foreground">
          {label}
        </label>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="shrink-0 inline-flex items-center gap-2 h-11 px-1 rounded-xl disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="text-xs font-medium text-muted-foreground w-6 text-right">{checked ? "On" : "Off"}</span>
        <span aria-hidden className={cn("relative w-11 h-6 rounded-full transition-colors", checked ? "bg-primary" : "bg-input")}>
          <span className={cn("absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-transform", checked && "translate-x-5")} />
        </span>
      </button>
    </div>
  );
}

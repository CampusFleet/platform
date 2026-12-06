"use client";
import React, { useRef } from "react";
import { cn } from "./cn";

/**
 * Tabs as pills. Horizontally scrollable on narrow screens; WAI-ARIA tabs keyboard model
 * (Left/Right/Home/End move and select; only the selected tab is in the Tab order).
 */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: React.ReactNode }[];
  className?: string;
  /** Accessible name of the tab list, e.g. "Bus sections". */
  label?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (i: number) => {
    const n = options.length;
    const next = ((i % n) + n) % n;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };
  const current = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className={cn("flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1 py-1", className)} role="tablist" aria-label={label}>
      {options.map((o, i) => {
        const selected = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") move(current + 1);
              else if (e.key === "ArrowLeft") move(current - 1);
              else if (e.key === "Home") move(0);
              else if (e.key === "End") move(options.length - 1);
              else return;
              e.preventDefault();
            }}
            className={cn(
              "shrink-0 h-10 px-3.5 rounded-xl text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground hover:text-foreground"
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

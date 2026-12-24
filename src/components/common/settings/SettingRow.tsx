"use client";

import React from "react";
import { InfoTip, cn } from "@/components/ui";

/** One setting: title + description on the left, its control on the right (stacked on phones). */
export function SettingRow({
  title,
  description,
  info,
  children,
  titleId,
  tone,
  tour,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Longer explanation behind an ⓘ button after the title (design.md 7b). */
  info?: { text: string; href?: string };
  children?: React.ReactNode;
  titleId?: string;
  tone?: "danger";
  /** data-tour anchor for coach-mark tours. */
  tour?: string;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0" data-tour={tour}>
      <div className="min-w-0">
        {info ? (
          <div className="flex min-w-0 items-center gap-0.5">
            <h3 id={titleId} className={cn("min-w-0 text-sm font-semibold", tone === "danger" ? "text-danger" : "text-foreground")}>
              {title}
            </h3>
            <InfoTip text={info.text} href={info.href} label={typeof title === "string" ? title : "this setting"} />
          </div>
        ) : (
          <h3 id={titleId} className={cn("text-sm font-semibold", tone === "danger" ? "text-danger" : "text-foreground")}>
            {title}
          </h3>
        )}
        {description && <p className="text-sm text-muted-foreground mt-0.5">{description}</p>}
      </div>
      {children && <div className="shrink-0 flex items-center gap-2">{children}</div>}
    </div>
  );
}

export function Divider() {
  return <div className="h-px bg-border" />;
}

/**
 * On/off switch (WAI-ARIA switch). 44 px tall hit area around a 24 px track; the thumb position and
 * an "On"/"Off" word carry the state, not colour alone.
 */
export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className="group inline-flex items-center gap-2 h-11 px-1 rounded-xl disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span aria-hidden className="text-xs font-medium text-muted-foreground w-6 text-right">
        {checked ? "On" : "Off"}
      </span>
      <span
        aria-hidden
        className={cn(
          "relative inline-flex h-6 w-11 items-center rounded-full border transition-colors",
          checked ? "bg-primary border-primary" : "bg-subtle border-input"
        )}
      >
        <span
          className={cn(
            "inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform",
            checked ? "translate-x-5" : "translate-x-0.5"
          )}
        />
      </span>
    </button>
  );
}

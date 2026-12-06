"use client";

import React from "react";
import { BusFront } from "lucide-react";

interface BusLoadingScreenProps {
  message?: string;
  subtitle?: string;
  fullScreen?: boolean;
  compact?: boolean;
}

/**
 * Route-level loading screen (design.md v2): brand mark, one plain message and a thin progress bar.
 * Announced politely to screen readers; the bar stops moving when the user prefers reduced motion.
 */
export default function BusLoadingScreen({
  message,
  subtitle = "Smart Fleet Gateway",
  fullScreen = true,
  compact = false,
}: BusLoadingScreenProps) {
  const text = message || "Loading…";

  const content = (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center text-center select-none ${compact ? "p-4 gap-3" : "p-8 gap-4 w-full max-w-sm"}`}
    >
      <span aria-hidden className={`${compact ? "w-10 h-10" : "w-14 h-14"} rounded-2xl bg-primary text-primary-foreground flex items-center justify-center`}>
        <BusFront className={compact ? "w-5 h-5" : "w-7 h-7"} />
      </span>
      <div className="space-y-1 min-w-0">
        <p className="text-sm font-semibold text-foreground">{text}</p>
        {subtitle && !compact && <p className="text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      <div aria-hidden className="w-40 max-w-full h-1 rounded-full bg-subtle overflow-hidden">
        <div className="h-full w-full rounded-full bg-primary motion-safe:animate-indeterminate-progress" />
      </div>
    </div>
  );

  if (!fullScreen) {
    return content;
  }

  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-background">{content}</div>;
}

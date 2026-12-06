import React from "react";
import { cn } from "./cn";

/** Status label. 12 px minimum. Pair colour with a word (and `dot` for live states); never colour alone. */
const TONES = {
  neutral: "bg-subtle text-muted-foreground border-border",
  blue: "bg-info-soft text-info border-info/30",
  green: "bg-success-soft text-success border-success/30",
  amber: "bg-warning-soft text-warning border-warning/30",
  red: "bg-danger-soft text-danger border-danger/30",
  brand: "bg-brand-50 text-brand-700 border-brand-200 dark:bg-brand-950 dark:text-brand-300 dark:border-brand-800",
  // Token-named aliases (same looks as blue/green/amber/red).
  info: "bg-info-soft text-info border-info/30",
  success: "bg-success-soft text-success border-success/30",
  warning: "bg-warning-soft text-warning border-warning/30",
  danger: "bg-danger-soft text-danger border-danger/30",
} as const;

export function Badge({ tone = "neutral", dot, className, children }: { tone?: keyof typeof TONES; dot?: boolean; className?: string; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 h-6 px-2 rounded-full border text-xs font-medium whitespace-nowrap", TONES[tone], className)}>
      {dot && <span aria-hidden className="w-1.5 h-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

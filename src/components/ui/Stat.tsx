import React from "react";
import { cn } from "./cn";

/** Number tile. Use inside a responsive grid (e.g. grid-cols-2 sm:grid-cols-4); never a fixed width. */
export function Stat({ label, value, hint, className }: { label: string; value: React.ReactNode; hint?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("p-3 rounded-xl bg-card border border-border min-w-0", className)}>
      <div className="text-xs font-medium text-muted-foreground truncate">{label}</div>
      <div className="mt-0.5 text-2xl font-bold tabular-nums text-foreground truncate">{value}</div>
      {hint && <div className="text-xs text-muted-foreground truncate">{hint}</div>}
    </div>
  );
}

import React from "react";
import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui";
import { flagLabel } from "@/lib/fuel/bills";

/** Fuel bill warnings as chips with the spec words (icon + word, never colour alone). */
export function FlagChips({ flags, className }: { flags: string[]; className?: string }) {
  if (!flags.length) return null;
  return (
    <ul className={`flex flex-wrap gap-1.5 ${className ?? ""}`} aria-label="Warnings">
      {flags.map((f) => (
        <li key={f}>
          <Badge tone="amber">
            <AlertTriangle aria-hidden className="w-3.5 h-3.5" />
            {flagLabel(f)}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

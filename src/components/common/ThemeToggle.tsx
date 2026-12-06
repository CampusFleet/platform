"use client";

import React from "react";
import { Laptop, Moon, Sun } from "lucide-react";
import { cn } from "@/components/ui";
import { useTheme } from "./ThemeProvider";

type ThemeChoice = "light" | "dark" | "system";

const CHOICES: { value: ThemeChoice; word: string; Icon: typeof Sun }[] = [
  { value: "light", word: "Light", Icon: Sun },
  { value: "dark", word: "Dark", Icon: Moon },
  { value: "system", word: "System", Icon: Laptop },
];

/**
 * Light / dark / system as a compact radio group (3 × 40 px = fits next to the logo at 360 px).
 * Words are read by screen readers and shown as tooltips; `showLabels` writes them out where there is room.
 */
export function ThemeToggle({ showLabels = false, className }: { showLabels?: boolean; className?: string }) {
  const { theme, setTheme } = useTheme();
  return (
    <div role="radiogroup" aria-label="Theme" className={cn("inline-flex shrink-0 items-center gap-0.5 rounded-xl border border-border bg-card p-0.5", className)}>
      {CHOICES.map(({ value, word, Icon }) => {
        const selected = theme === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={selected}
            title={word}
            onClick={() => setTheme(value)}
            className={cn(
              "inline-flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-lg px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-subtle hover:text-foreground"
            )}
          >
            <Icon aria-hidden className="h-4 w-4" />
            <span className={showLabels ? "" : "sr-only"}>{word}</span>
          </button>
        );
      })}
    </div>
  );
}

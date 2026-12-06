"use client";

import React from "react";
import { Laptop, Moon, Sun } from "lucide-react";
import { Segmented } from "@/components/ui";
import { useTheme } from "./ThemeProvider";

type ThemeChoice = "light" | "dark" | "system";

/** Light / dark / system switch built on the kit's Segmented tabs (icon + word, arrow keys). */
export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const option = (Icon: typeof Sun, word: string) => (
    <span className="inline-flex items-center gap-1.5">
      <Icon aria-hidden className="w-4 h-4" />
      <span>{word}</span>
    </span>
  );
  return (
    <Segmented<ThemeChoice>
      label="Theme"
      value={theme as ThemeChoice}
      onChange={(v) => setTheme(v)}
      options={[
        { value: "light", label: option(Sun, "Light") },
        { value: "dark", label: option(Moon, "Dark") },
        { value: "system", label: option(Laptop, "System") },
      ]}
    />
  );
}

"use client";

import React from "react";
import { PASS_TEXT } from "@/lib/boarding/pass-colour-shared";

/**
 * Colour check for staff buttons: the colour every student's bus pass shows this second (dark text on it),
 * so the conductor holds the pass next to the button and checks they match. Without the feed the button
 * keeps its normal look and `ColourCheckNote` says the check is off.
 */
export function passColourStyle(colour: string | null): React.CSSProperties | undefined {
  return colour ? { backgroundColor: colour, color: PASS_TEXT, transition: "background-color 300ms" } : undefined;
}

export function ColourCheckNote({ colour, className }: { colour: string | null; className?: string }) {
  return (
    <p className={className ?? "text-xs text-center text-muted-foreground"} aria-live="polite">
      {colour ? "The student's pass colour must match this button." : "Colour check off (no connection)."}
    </p>
  );
}

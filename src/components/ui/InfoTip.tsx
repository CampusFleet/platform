"use client";
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Info } from "lucide-react";
import { IconButton } from "./Button";
import { cn } from "./cn";
import { useAnchoredPopover } from "./useAnchoredPopover";

/**
 * Popup tip ("ⓘ") next to a heading: holds the explanation that used to sit under the heading (design.md 7b).
 * NN/g popup tip: opens on click / tap / Enter / Space only, never on hover. WCAG 2.2 SC 1.4.13: stays open
 * until dismissed (Escape, a press outside, or the button again); Escape puts focus back on the button.
 * Only one tip is open at a time. The panel sits in the top layer (useAnchoredPopover), so Cards, Sheets
 * and the sticky header cannot clip it; Escape inside a Sheet closes the tip, not the Sheet.
 */
export type InfoTipProps = {
  /** The explanation: 1–2 short sentences. */
  text: string;
  /** "Learn more" link, usually `guideHref(role)` (the role's How it works page). */
  href?: string;
  /** Heading text; the button is named "About <label>". */
  label: string;
  className?: string;
};

/** Width of the panel in px (20 rem); useAnchoredPopover caps it at the screen width. */
const PANEL_WIDTH = 320;

// ---- Pure logic (unit tested in src/test/info-tip.test.ts; the repo's tests run without a DOM) ----

export type InfoTipEvent = "toggle" | "escape" | "outside" | "focus-out" | "other-opened";
/** Next state of one tip. `refocus`: put focus back on the trigger (only after Escape). */
export function infoTipNext(open: boolean, event: InfoTipEvent): { open: boolean; refocus: boolean } {
  if (event === "toggle") return { open: !open, refocus: false };
  if (event === "escape") return { open: false, refocus: open };
  return { open: false, refocus: false };
}

/** True when a press landed outside both the trigger wrapper and the panel. */
export function isOutsidePress(target: Node | null, ...inside: Array<{ contains(n: Node | null): boolean } | null | undefined>): boolean {
  if (!target) return true;
  return !inside.some((el) => el?.contains(target));
}

/** One open tip on the page: opening a tip closes the one that was open. */
let openTip: { id: string; close: () => void } | null = null;
export function claimInfoTip(id: string, close: () => void): void {
  if (openTip && openTip.id !== id) openTip.close();
  openTip = { id, close };
}
export function releaseInfoTip(id: string): void {
  if (openTip?.id === id) openTip = null;
}

// ---- Component ----

/** The card shown when the tip is open. Exported for tests; use InfoTip in screens. */
export const InfoTipPanel = React.forwardRef<HTMLDivElement, { id: string; text: string; href?: string; label: string; style?: React.CSSProperties }>(
  function InfoTipPanel({ id, text, href, label, style }, ref) {
    return (
      <div
        ref={ref}
        id={id}
        role="dialog"
        aria-label={`About ${label}`}
        style={style}
        className={cn(
          "z-[55] overflow-y-auto overscroll-contain rounded-xl bg-card border border-border shadow-lg p-3",
          "max-w-[min(20rem,calc(100vw-2rem))] text-sm text-foreground leading-relaxed font-normal text-left whitespace-normal",
          "motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150"
        )}
      >
        <p>{text}</p>
        {href && (
          <Link
            href={href}
            className="mt-2 inline-flex items-center min-h-11 -mb-2 rounded-lg text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Learn more <span aria-hidden>&nbsp;→</span>
          </Link>
        )}
      </div>
    );
  }
);

export function InfoTip({ text, href, label, className }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const autoId = useId();
  const id = `tip${autoId.replace(/:/g, "")}`;
  const { style } = useAnchoredPopover(open, buttonRef, panelRef, { width: PANEL_WIDTH, minHeight: 0, maxHeight: 360 });

  const openRef = useRef(open);
  openRef.current = open;
  const send = useCallback((event: InfoTipEvent) => {
    const next = infoTipNext(openRef.current, event);
    openRef.current = next.open;
    setOpen(next.open);
    if (next.refocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    claimInfoTip(id, () => send("other-opened"));
    // Capture on window runs before a Sheet's document listener, so Escape closes only the tip.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      send("escape");
    };
    const onDown = (e: PointerEvent) => {
      if (isOutsidePress(e.target as Node | null, rootRef.current, panelRef.current)) send("outside");
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      releaseInfoTip(id);
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open, id, send]);

  return (
    <div
      ref={rootRef}
      className={cn("inline-flex shrink-0 align-middle", className)}
      onBlur={(e) => {
        // Tabbing past the tip closes it; a click on the panel text (relatedTarget null) does not.
        const to = e.relatedTarget as Node | null;
        if (open && to && isOutsidePress(to, rootRef.current, panelRef.current)) send("focus-out");
      }}
    >
      <IconButton
        ref={buttonRef}
        label={`About ${label}`}
        title={undefined}
        icon={<Info className="h-4 w-4" />}
        aria-expanded={open}
        aria-controls={id}
        aria-haspopup="dialog"
        onClick={() => send("toggle")}
        className="-my-2.5 text-muted-foreground hover:text-foreground aria-expanded:text-primary active:scale-100"
      />
      {open && <InfoTipPanel ref={panelRef} id={id} text={text} href={href} label={label} style={style} />}
    </div>
  );
}

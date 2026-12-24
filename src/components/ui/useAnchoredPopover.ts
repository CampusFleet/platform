"use client";
import { useCallback, useLayoutEffect, useState, type CSSProperties, type RefObject } from "react";
/**
 * Positions a floating panel (dropdown list, menu) next to its trigger.
 * - Top layer: the panel gets `popover="manual"` and is shown with showPopover() where supported
 *   (Popover API, Baseline 2024), so no parent `overflow: hidden`, stacking context or z-index can hide it.
 *   Without the API it still works as a fixed element portalled to <body> (callers portal it).
 * - Placement: below the trigger, flipped above when there is more room there. "Room" ends at the mobile
 *   bottom nav (`[data-bottom-nav]`) as well as the screen edge, which CSS anchor positioning cannot know.
 * - Follows the trigger on scroll, resize, on-screen keyboard (visualViewport) and trigger size changes.
 */
export type PopoverPlacement = "bottom" | "top";
const EDGE_PX = 8;
export const supportsPopover = () => typeof HTMLElement !== "undefined" && Object.prototype.hasOwnProperty.call(HTMLElement.prototype, "popover");
function viewportHeight() {
  return window.visualViewport?.height ?? window.innerHeight;
}
/** Bottom of the usable screen: the top of the mobile bottom nav when it is showing. */
function usableBottom(vh: number): number {
  const nav = document.querySelector<HTMLElement>("[data-bottom-nav]");
  const r = nav?.getBoundingClientRect();
  return r && r.height > 0 && r.top < vh ? r.top : vh;
}
export function useAnchoredPopover(
  open: boolean,
  anchorRef: RefObject<HTMLElement | null>,
  panelRef: RefObject<HTMLElement | null>,
  {
    gap = 6,
    maxHeight = 320,
    minHeight = 132,
    width: fixedWidth,
  }: {
    gap?: number;
    maxHeight?: number;
    minHeight?: number;
    /** Panel width in px (still capped at the screen width). Default: the trigger's width, at least 180 px. */
    width?: number;
  } = {}
): { style: CSSProperties; placement: PopoverPlacement; ready: boolean } {
  const [state, setState] = useState<{ style: CSSProperties; placement: PopoverPlacement } | null>(null);
  const place = useCallback(() => {
    const a = anchorRef.current?.getBoundingClientRect();
    const panel = panelRef.current;
    if (!a || !panel) return;
    const vh = viewportHeight();
    const vw = document.documentElement.clientWidth;
    const below = usableBottom(vh) - a.bottom - gap - EDGE_PX;
    const above = a.top - gap - EDGE_PX;
    const wanted = Math.min(maxHeight, panel.scrollHeight);
    const placement: PopoverPlacement = below < wanted && above > below ? "top" : "bottom";
    const room = placement === "top" ? above : below;
    const width = Math.min(fixedWidth ?? Math.max(a.width, 180), vw - 2 * EDGE_PX);
    const left = Math.min(Math.max(a.left, EDGE_PX), vw - EDGE_PX - width);
    setState({
      placement,
      style: {
        position: "fixed",
        margin: 0,
        // Every side set explicitly (never the `inset` shorthand): React clears a removed longhand, which
        // would bring back the popover default `inset: 0` and pin the list to the screen edge.
        left,
        right: "auto",
        top: placement === "top" ? "auto" : a.bottom + gap,
        bottom: placement === "top" ? vh - a.top + gap : "auto",
        width,
        height: "auto",
        maxHeight: Math.max(minHeight, Math.min(maxHeight, room)),
      },
    });
  }, [anchorRef, panelRef, gap, maxHeight, minHeight, fixedWidth]);
  useLayoutEffect(() => {
    if (!open) {
      setState(null);
      return;
    }
    const panel = panelRef.current;
    if (panel && supportsPopover()) {
      panel.setAttribute("popover", "manual");
      try {
        if (!panel.matches(":popover-open")) panel.showPopover();
      } catch {
        /* already shown or detached: fixed positioning still applies */
      }
    }
    place();
    const raf = requestAnimationFrame(place); // again once fonts / content have their final size
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    if (anchorRef.current) ro?.observe(anchorRef.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
      try {
        if (panel?.matches(":popover-open")) panel.hidePopover();
      } catch {
        /* removed with the panel */
      }
    };
  }, [open, place, anchorRef, panelRef]);
  return {
    // Hidden until measured, so the panel never flashes at the popover default (centre of the screen).
    style: state?.style ?? { position: "fixed", margin: 0, top: 0, left: 0, right: "auto", bottom: "auto", visibility: "hidden" },
    placement: state?.placement ?? "bottom",
    ready: state !== null,
  };
}

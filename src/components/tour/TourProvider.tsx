"use client";
/**
 * Coach-mark tours on the real screens (Driver.js 1.x, MIT). The user's own data, no demo data.
 *
 * - Anchor real elements with `data-tour="<anchor>"` (never CSS classes).
 * - `useAutoTour(id, steps, ready)` in the page: starts once per tour id (seen state on the account via
 *   /api/guides `action: "tour"`, localStorage as a fast cache), and replays when the URL has `?tour=<id>`.
 * - A tour only points; it never clicks or submits. Steps whose element is missing or whose feature is off
 *   (`when`) are skipped; if none remain the tour does not start.
 * - URL is read in an effect (not useSearchParams in the root layout, which made every page client-rendered).
 * - `holdTours(key, on)`: overlays that must come first (the intro video, IntroVideoGate) hold auto-start, including
 *   `?tour=` replays. Held = any key on. Released → tours start normally (600 ms timer). A running tour is never destroyed.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { DriveStep, Driver } from "driver.js";
import type { ValidationLocksConfig } from "@/lib/types";
import { useAttendancePolicy } from "@/lib/attendance";

type Ctx = { locks: ValidationLocksConfig };
export interface TourStep {
  /** data-tour value of the target element. */
  anchor: string;
  title: string;
  /** One or two short sentences. */
  description: string | ((ctx: Ctx) => string);
  when?: (ctx: Ctx) => boolean;
  side?: "top" | "bottom" | "left" | "right";
}

interface TourCtxValue {
  startTour: (id: string, steps: TourStep[]) => boolean;
  /** Turn one hold on/off. Auto tours wait while any hold is on. */
  holdTours: (key: string, on: boolean) => void;
  held: boolean;
}
const TourCtx = createContext<TourCtxValue>({ startTour: () => false, holdTours: () => {}, held: false });
/** Tours already started in this page load. Re-renders, remounts and settings refreshes must not restart them. */
const startedThisSession = new Set<string>();
export const useTour = () => useContext(TourCtx);
const LOCAL_KEY = (id: string) => `campusfleet_tour_${id}`;

function markSeen(id: string) {
  try {
    localStorage.setItem(LOCAL_KEY(id), "1");
  } catch {}
  void fetch("/api/guides", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "tour", tourId: id }),
  }).catch(() => {});
}

async function seenOnAccount(id: string): Promise<boolean> {
  try {
    if (localStorage.getItem(LOCAL_KEY(id))) return true;
  } catch {}
  try {
    const r = await fetch(`/api/guides?tour=${encodeURIComponent(id)}`, { cache: "no-store" });
    const d = await r.json();
    if (d?.seen) localStorage.setItem(LOCAL_KEY(id), "1");
    return Boolean(d?.seen);
  } catch {
    return false;
  }
}

/** Adds or removes `key` in `holds`; returns whether tours are held afterwards. */
export function applyHold(holds: Set<string>, key: string, on: boolean): boolean {
  if (on) holds.add(key);
  else holds.delete(key);
  return holds.size > 0;
}

/** May an auto tour be scheduled now? Never while held; otherwise once per page load, or on a `?tour=` replay. */
export function canAutoStart({ ready, held, replay, startedBefore }: { ready: boolean; held: boolean; replay: boolean; startedBefore: boolean }): boolean {
  return ready && !held && (replay || !startedBefore);
}

/**
 * Body of useAutoTour's effect (pure apart from the timer; tested in src/test/tour-hold.test.ts). Schedules the
 * tour after `delayMs` when `canAutoStart`; returns the cleanup, which cancels a pending start (e.g. a hold came on).
 */
export function runAutoTour(o: {
  ready: boolean;
  held: boolean;
  replay: boolean;
  startedBefore: boolean;
  isSeen: () => Promise<boolean>;
  start: () => void;
  delayMs?: number;
}): () => void {
  if (!canAutoStart(o)) return () => {};
  let cancelled = false;
  const t = setTimeout(async () => {
    if (cancelled) return;
    if (o.replay || !(await o.isSeen())) {
      if (!cancelled) o.start();
    }
  }, o.delayMs ?? 600);
  return () => {
    cancelled = true;
    clearTimeout(t);
  };
}

export function TourProvider({ children }: { children: React.ReactNode }) {
  const { locks } = useAttendancePolicy();
  const ctx = useMemo(() => ({ locks }), [locks]);
  // Read through a ref so `startTour` keeps one identity. When it changed with `locks` (settings fetch after
  // load, every tab focus), each page's useAutoTour effect re-ran and destroyed + restarted the open tour: flicker.
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const active = useRef<Driver | null>(null);
  const activeId = useRef<string | null>(null);

  useEffect(() => () => active.current?.destroy(), []);

  const startTour = useCallback(
    (id: string, raw: TourStep[]) => {
      if (typeof window === "undefined") return false;
      if (activeId.current === id) return true; // already showing: never tear down and redraw
      const ctx = ctxRef.current;
      const steps: DriveStep[] = raw
        .filter((s) => (!s.when || s.when(ctx)) && document.querySelector(`[data-tour="${s.anchor}"]`))
        .map((s) => ({
          element: `[data-tour="${s.anchor}"]`,
          popover: { title: s.title, description: typeof s.description === "function" ? s.description(ctx) : s.description, side: s.side, align: "center" },
        }));
      if (steps.length === 0) return false;
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      activeId.current = id;
      startedThisSession.add(id);
      void import("driver.js").then(({ driver }) => {
        if (activeId.current !== id) return; // superseded before driver.js loaded
        active.current?.destroy();
        activeId.current = id; // the previous tour's onDestroyed cleared it
        const d = driver({
          steps,
          animate: !reduceMotion,
          smoothScroll: !reduceMotion,
          allowClose: true,
          allowKeyboardControl: true,
          showProgress: true,
          progressText: "Step {{current}} of {{total}}",
          nextBtnText: "Next",
          prevBtnText: "Back",
          doneBtnText: "Done",
          overlayColor: "#000",
          overlayOpacity: 0.55,
          stagePadding: 6,
          stageRadius: 12,
          disableActiveInteraction: true, // pointing only: the highlighted button can't be pressed by accident
          popoverClass: "campusfleet-tour-popover",
          onPopoverRender: (popover) => {
            // Labelled dialog, focus on the Next button (keyboard and screen readers).
            const el = popover.wrapper;
            el.setAttribute("role", "dialog");
            el.setAttribute("aria-modal", "false");
            popover.title.id = "cf-tour-title";
            popover.description.id = "cf-tour-desc";
            el.setAttribute("aria-labelledby", "cf-tour-title");
            el.setAttribute("aria-describedby", "cf-tour-desc");
            popover.closeButton.setAttribute("aria-label", "Close tour");
            requestAnimationFrame(() => popover.nextButton.focus());
          },
          onDestroyed: () => {
            markSeen(id);
            if (active.current === d) {
              active.current = null;
              activeId.current = null;
            }
          },
        });
        active.current = d;
        d.drive();
      });
      return true;
    },
    []
  );

  const holds = useRef(new Set<string>());
  const [held, setHeld] = useState(false);
  // Only blocks new auto starts; never touches `active` (a tour already on screen keeps running).
  const holdTours = useCallback((key: string, on: boolean) => setHeld(applyHold(holds.current, key, on)), []);
  const value = useMemo(() => ({ startTour, holdTours, held }), [startTour, holdTours, held]);
  return <TourCtx.Provider value={value}>{children}</TourCtx.Provider>;
}

/**
 * Start `id` once per user when `ready`, and whenever the URL has `?tour=<id>` (replay from "How it works").
 * Waits while tours are held (`holdTours`); the `?tour=` replay runs once per mount, after the hold is released.
 */
export function useAutoTour(id: string, steps: TourStep[], ready = true) {
  const { startTour, held } = useTour();
  const stepsRef = useRef(steps);
  stepsRef.current = steps;
  const replayed = useRef(false);
  useEffect(() => {
    const replay = !replayed.current && new URLSearchParams(window.location.search).get("tour") === id;
    return runAutoTour({
      ready,
      held,
      replay,
      startedBefore: startedThisSession.has(id),
      isSeen: () => seenOnAccount(id),
      start: () => {
        if (startTour(id, stepsRef.current) && replay) replayed.current = true;
      },
    });
  }, [id, ready, held, startTour]);
}

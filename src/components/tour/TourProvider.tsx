"use client";

/**
 * Coach-mark tour system: points arrows at real elements in the live portal.
 * Library: Driver.js 1.x (MIT, ~5 kB). No demo data; the user sees their own data.
 *
 * Usage:
 *   1. Add `data-tour="<anchor>"` to real elements (design.md: stable over refactors, never on CSS classes).
 *   2. Import startTour / useTour; pass the tour id. Tours launch automatically on first visit (once per id,
 *      stored in users.guides_seen via /api/guides) and can be replayed from "How it works" in the account menu.
 *
 * Rules:
 *   - The tour only *points*; it never clicks, fills or submits anything.
 *   - If a step's element isn't on-screen the step is skipped (the user may be on a different page, or the
 *     feature may be turned off). If all steps are skipped, the tour doesn't start.
 *   - Boarding steps are built from live settings (ctx.locks) so they never mention a method that is off.
 *   - Students and teachers never see trip ids/codes; tours follow the same rule.
 */

import React, { createContext, useCallback, useContext, useEffect, useRef } from "react";
import type { DriveStep } from "driver.js";
import { ValidationLocksConfig } from "@/lib/types";
import { useAttendancePolicy } from "@/lib/attendance";
import { useSearchParams } from "next/navigation";

export interface TourStep {
  /** data-tour value of the target element. */
  anchor: string;
  title: string;
  /** One or two short sentences. */
  description: string | ((ctx: { locks: ValidationLocksConfig }) => string);
  /** Skip this step when false. Use to hide steps for switched-off features. */
  when?: (ctx: { locks: ValidationLocksConfig }) => boolean;
  /** Side hint for driver.js. Driver calculates it automatically if omitted. */
  side?: "top" | "bottom" | "left" | "right";
}

export interface TourDefinition {
  id: string;
  /** Bump to show the tour again after a big change. */
  version: number;
}

interface TourContextValue {
  startTour: (id: string, steps: TourStep[]) => void;
}

const TourCtx = createContext<TourContextValue>({ startTour: () => {} });
export const useTour = () => useContext(TourCtx);

const LOCAL_KEY = (id: string) => `campusfleet_tour_${id}`;

export function TourProvider({ children }: { children: React.ReactNode }) {
  const { locks } = useAttendancePolicy();
  const ctx = { locks };
  const driverRef = useRef<any>(null);
  const params = useSearchParams();

  const startTour = useCallback(
    (id: string, rawSteps: TourStep[]) => {
      if (typeof window === "undefined") return;
      import("driver.js").then(({ driver }) => {
        driverRef.current?.destroy();
        const steps: DriveStep[] = rawSteps
          .filter((s) => (!s.when || s.when(ctx)) && !!document.querySelector(`[data-tour="${s.anchor}"]`))
          .map((s) => ({
            element: `[data-tour="${s.anchor}"]`,
            popover: {
              title: s.title,
              description: typeof s.description === "function" ? s.description(ctx) : s.description,
              side: s.side,
              align: "center",
            },
          }));
        if (steps.length === 0) return;
        const d = driver({
          allowClose: true,
          allowKeyboardControl: true,
          showProgress: true,
          progressText: "{{current}} of {{total}}",
          smoothScroll: true,
          overlayOpacity: 0.42,
          stagePadding: 6,
          popoverClass: "campusfleet-tour-popover",
          onDestroyStarted: () => {
            d.destroy();
            void markSeen(id);
          },
        });
        driverRef.current = d;
        d.setSteps(steps);
        d.drive();
        void markSeen(id);
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locks]
  );

  /* Auto-start a tour when ?tour=<id> is in the URL.
     Portals link here from "How it works" to replay a specific tour. */
  const qTourId = params?.get("tour");
  useEffect(() => {
    if (!qTourId) return;
    // The page must mount its tour registry first. Use a small delay so data-tour elements are in the DOM.
    const t = setTimeout(() => window.dispatchEvent(new CustomEvent("cf:replay-tour", { detail: qTourId })), 400);
    return () => clearTimeout(t);
  }, [qTourId]);

  return <TourCtx.Provider value={{ startTour }}>{children}</TourCtx.Provider>;
}

async function markSeen(id: string) {
  localStorage.setItem(LOCAL_KEY(id), "1");
  await fetch("/api/guides", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "seen", role: "student", version: 1 }),
  }).catch(() => {});
}

/**
 * Hook used inside a page/component to auto-start a tour on first visit and replay it on `?tour=<id>`.
 * @param id - unique tour id, e.g. "student-home"
 * @param steps - step definitions
 * @param ready - wait until this is true (e.g. data has loaded)
 */
export function useAutoTour(id: string, steps: TourStep[], ready = true) {
  const { startTour } = useTour();
  const done = useRef(false);
  const stepsRef = useRef(steps);
  stepsRef.current = steps;

  useEffect(() => {
    if (!ready) return;
    // Auto-start once per device (localStorage gate; account gate is set by markSeen)
    if (!done.current && !localStorage.getItem(LOCAL_KEY(id))) {
      done.current = true;
      const t = setTimeout(() => startTour(id, stepsRef.current), 600);
      return () => clearTimeout(t);
    }
  }, [id, startTour, ready]);

  useEffect(() => {
    const handler = (e: Event) => {
      if ((e as CustomEvent).detail === id) startTour(id, stepsRef.current);
    };
    window.addEventListener("cf:replay-tour", handler);
    return () => window.removeEventListener("cf:replay-tour", handler);
  }, [id, startTour]);
}

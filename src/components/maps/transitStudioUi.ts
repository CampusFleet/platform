"use client";

import { useEffect, useState, type RefObject } from "react";

/** True below the `sm` breakpoint (640 px). Used to show modal panels as bottom sheets on phones. */
export function useIsPhone(): boolean {
  const [isPhone, setIsPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const update = () => setIsPhone(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return isPhone;
}

/** Live height of an element, so panels can sit below a toolbar that wraps on narrow screens. */
export function useElementHeight(ref: RefObject<HTMLElement>): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight));
    ro.observe(el);
    setHeight(el.offsetHeight);
    return () => ro.disconnect();
  }, [ref]);
  return height;
}

export const STUDIO_ZONES = [
  { code: "ZONE_A", label: "Zone A", tone: "success" },
  { code: "ZONE_B", label: "Zone B", tone: "info" },
  { code: "ZONE_C", label: "Zone C", tone: "brand" },
  { code: "ZONE_D", label: "Zone D", tone: "warning" },
] as const;

const ZONE_TONES = ["success", "info", "brand", "warning", "neutral"] as const;

export function zoneInfo(code?: string) {
  const clean = (code || "").trim().toUpperCase();
  const known = STUDIO_ZONES.find((z) => z.code === clean);
  if (known) return known;
  if (!clean) return { code: "", label: "Zone unset", tone: "neutral" as const };
  const suffix = clean.replace(/^ZONE_/, "");
  const hash = suffix.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return {
    code: clean,
    label: `Zone ${suffix}`,
    tone: ZONE_TONES[hash % ZONE_TONES.length],
  };
}

/** Floating panel over the map (non-modal): full width at the bottom on phones, a card on the right from `sm`. */
export const FLOATING_PANEL =
  "absolute z-20 inset-x-3 bottom-3 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-[22rem] max-w-[calc(100vw-2rem)] max-h-[60dvh] overflow-y-auto rounded-2xl bg-card border border-border shadow-lg p-4 space-y-3";

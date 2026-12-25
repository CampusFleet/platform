"use client";
import React, { useEffect, useRef, useState } from "react";
import { BRAND, addArea, createPin, fitToPoints, loadMap, type AreaHandle, type MLMap, type PinMarker } from "@/lib/maps/maplibre";

/** A place on the fuel maps: an approved pump (with its circle) or where a bill photo was taken. */
export interface FuelMapPoint {
  id: string;
  latitude: number;
  longitude: number;
  label: string;
  kind: "pump" | "bill";
  radiusM?: number;
}
const COLOURS = { pump: "#059669", bill: BRAND.violet } as const;
function dotElement(kind: FuelMapPoint["kind"], label: string): HTMLElement {
  const wrap = document.createElement("div");
  wrap.style.cssText = "position:relative;width:16px;height:16px";
  const dot = document.createElement("div");
  dot.style.cssText = `width:16px;height:16px;border-radius:50%;background:${COLOURS[kind]};border:2px solid #fff;box-shadow:0 1px 2px rgba(0,0,0,.35);box-sizing:border-box`;
  wrap.appendChild(dot);
  const t = document.createElement("div");
  t.textContent = label.length > 30 ? `${label.slice(0, 29)}…` : label; // text only, never HTML
  t.style.cssText = "position:absolute;top:18px;left:50%;transform:translateX(-50%);font:600 12px Inter,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;background:rgba(255,255,255,.92);padding:1px 6px;border-radius:6px;white-space:nowrap";
  wrap.appendChild(t);
  return wrap;
}
/** Read-only MapLibre map of pumps (green, with radius) and bill places (violet). Redraws when `points` change. */
export function FuelPointsMap({ points, center, className, ariaLabel }: { points: FuelMapPoint[]; center?: { latitude: number; longitude: number } | null; className?: string; ariaLabel: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<{ lib: typeof import("maplibre-gl"); map: MLMap } | null>(null);
  const drawn = useRef<{ pins: PinMarker[]; areas: AreaHandle[] }>({ pins: [], areas: [] });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = points[0];
  useEffect(() => {
    let alive = true;
    if (!box.current) return;
    // No points yet: the campus, else the middle of the default geocode area (Uttarakhand).
    const start = first ? { latitude: first.latitude, longitude: first.longitude } : center ?? { latitude: 30.1, longitude: 79.3 };
    loadMap(box.current, { center: start, zoom: first ? 15 : center ? 13 : 7, navigation: true, isCancelled: () => !alive })
      .then((m) => {
        if (!alive) return m.map.remove();
        map.current = m;
        setReady(true);
      })
      .catch(() => alive && setError("The map could not load."));
    return () => {
      alive = false;
      map.current?.map.remove();
      map.current = null;
    };
    // The map is made once; points are drawn by the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    for (const p of drawn.current.pins) p.remove();
    for (const a of drawn.current.areas) a.remove();
    drawn.current = { pins: [], areas: [] };
    for (const p of points) {
      if (p.kind === "pump" && p.radiusM) drawn.current.areas.push(addArea(m.map, p, p.radiusM, { color: COLOURS.pump, fillOpacity: 0.12, strokeWidth: 2 }));
      drawn.current.pins.push(createPin(m.lib, m.map, { position: p, element: dotElement(p.kind, p.label), title: p.label, passive: true }));
    }
    fitToPoints(m.map, points.map((p) => [p.latitude, p.longitude]), { maxZoom: 16 });
  }, [ready, points]);
  if (error) return <p className="text-sm text-muted-foreground rounded-xl border border-border p-3">{error}</p>;
  return <div ref={box} role="img" aria-label={ariaLabel} className={className ?? "h-64 w-full rounded-2xl border border-border overflow-hidden"} />;
}

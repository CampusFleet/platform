"use client";
import React, { useEffect, useRef, useState } from "react";
import { BRAND, addArea, createPin, loadMap, onMapClick, type AreaHandle, type MLMap, type PinMarker } from "@/lib/maps/maplibre";

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** Brand-violet pin for the area centre, anchored at its tip. */
const CENTRE_PIN =
  "data:image/svg+xml;charset=UTF-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="40" viewBox="0 0 28 40"><path d="M14 1C7 1 1.5 6.4 1.5 13.3 1.5 22.5 14 39 14 39s12.5-16.5 12.5-25.7C26.5 6.4 21 1 14 1z" fill="${BRAND.violet}" stroke="#fff" stroke-width="2"/><circle cx="14" cy="13.5" r="4.5" fill="#fff"/></svg>`
  );

/** Grey dot with a text label (reference place such as the campus gate). Text is set with textContent. */
function referenceElement(label?: string): HTMLElement {
  const dot = document.createElement("div");
  dot.style.cssText = "position:relative;width:14px;height:14px;border-radius:50%;background:#64748b;border:2px solid #fff;box-shadow:0 1px 2px rgba(0,0,0,.3);box-sizing:border-box";
  if (label) {
    const t = document.createElement("div");
    t.textContent = label;
    t.style.cssText = "position:absolute;top:16px;left:50%;transform:translateX(-50%);font:600 12px Inter,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;background:rgba(255,255,255,.9);padding:1px 6px;border-radius:6px;white-space:nowrap";
    dot.appendChild(t);
  }
  return dot;
}

/**
 * Map for placing one circular area (e.g. campus parking). Drag the pin, or tap the map, to move the centre.
 * The circle shows the area size. A second, fixed pin marks a reference place (e.g. the campus gate).
 */
export function AreaPickerMap({
  value,
  radiusM,
  reference,
  referenceLabel,
  onChange,
  className,
}: {
  value: LatLng;
  radiusM: number;
  reference?: LatLng | null;
  referenceLabel?: string;
  onChange: (p: LatLng) => void;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const pin = useRef<PinMarker | null>(null);
  const circle = useRef<AreaHandle | null>(null);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const radiusRef = useRef(radiusM);
  radiusRef.current = radiusM;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    if (!box.current) return;
    loadMap(box.current, { center: value, zoom: 17, navigation: true, isCancelled: () => !alive })
      .then(({ lib, map: m }) => {
        if (!alive) {
          m.remove();
          return;
        }
        map.current = m;
        if (reference) createPin(lib, m, { position: reference, element: referenceElement(referenceLabel), title: referenceLabel, passive: true });
        circle.current = addArea(m, value, radiusRef.current, { color: BRAND.violet, fillOpacity: 0.15, strokeWidth: 2 });
        const move = (c: LatLng) => {
          circle.current?.setCenter(c);
          changeRef.current(c);
        };
        pin.current = createPin(lib, m, {
          position: value,
          iconUrl: CENTRE_PIN,
          width: 28,
          height: 40,
          anchor: [14, 39],
          draggable: true,
          title: "Drag to move the area",
          zIndex: 10,
          onDrag: (c) => circle.current?.setCenter(c),
          onDragEnd: move,
        });
        pin.current.el.style.cursor = "grab";
        onMapClick(m, (latitude, longitude) => {
          const c = { latitude, longitude };
          pin.current?.setPosition(c);
          move(c);
        });
      })
      .catch(() => alive && setError("The map could not load. Enter the position below."));
    return () => {
      alive = false;
      map.current?.remove();
      map.current = null;
      pin.current = null;
      circle.current = null;
    };
    // The map is made once; later changes are applied by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Position changed from outside (typed in, or "use my position").
  useEffect(() => {
    const cur = pin.current?.getPosition();
    if (!pin.current || (cur && Math.abs(cur.latitude - value.latitude) < 1e-6 && Math.abs(cur.longitude - value.longitude) < 1e-6)) return;
    pin.current.setPosition(value);
    circle.current?.setCenter(value);
    map.current?.easeTo({ center: [value.longitude, value.latitude], duration: 300 });
  }, [value.latitude, value.longitude]);

  useEffect(() => {
    circle.current?.setRadius(radiusM);
  }, [radiusM]);

  if (error) return <p className="text-sm text-muted-foreground rounded-xl border border-border p-3">{error}</p>;
  return <div ref={box} role="application" aria-label="Map. Drag the pin or tap the map to place the area." className={className ?? "h-64 w-full rounded-xl border border-border overflow-hidden"} />;
}

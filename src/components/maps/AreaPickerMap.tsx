"use client";
import React, { useEffect, useRef, useState } from "react";
import { setOptions, importLibrary } from "@googlemaps/js-api-loader";
import { DARK_MAP_STYLES } from "./google/mapStyles";

export interface LatLng {
  latitude: number;
  longitude: number;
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
  const map = useRef<google.maps.Map | null>(null);
  const pin = useRef<google.maps.Marker | null>(null);
  const circle = useRef<google.maps.Circle | null>(null);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const [error, setError] = useState<string | null>(null);
  const key = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";

  useEffect(() => {
    if (!key) {
      setError("The map is not set up (no Google Maps key). Enter the position below.");
      return;
    }
    let alive = true;
    (window as any).gm_authFailure = () => alive && setError("The map could not load. Enter the position below.");
    setOptions({ key, v: "weekly" });
    importLibrary("maps")
      .then((lib) => {
        if (!alive || !box.current || map.current) return;
        const center = { lat: value.latitude, lng: value.longitude };
        const dark = document.documentElement.classList.contains("dark");
        const m = new lib.Map(box.current, {
          center,
          zoom: 17,
          disableDefaultUI: true,
          zoomControl: true,
          mapTypeControl: true,
          gestureHandling: "greedy",
          clickableIcons: false,
          styles: dark ? DARK_MAP_STYLES : [],
        });
        map.current = m;
        if (reference) {
          new google.maps.Marker({
            map: m,
            position: { lat: reference.latitude, lng: reference.longitude },
            title: referenceLabel,
            label: referenceLabel ? { text: referenceLabel, fontSize: "12px", fontWeight: "600" } : undefined,
            icon: { path: google.maps.SymbolPath.CIRCLE, scale: 7, fillColor: "#64748b", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2 },
            clickable: false,
          });
        }
        circle.current = new google.maps.Circle({
          map: m,
          center,
          radius: radiusM,
          fillColor: "#7c3aed",
          fillOpacity: 0.15,
          strokeColor: "#7c3aed",
          strokeWeight: 2,
          clickable: false,
        });
        const p = new google.maps.Marker({ map: m, position: center, draggable: true, title: "Drag to move the area", cursor: "grab" });
        pin.current = p;
        const move = (ll: google.maps.LatLng | null | undefined) => {
          if (!ll) return;
          circle.current?.setCenter(ll);
          changeRef.current({ latitude: Number(ll.lat().toFixed(6)), longitude: Number(ll.lng().toFixed(6)) });
        };
        p.addListener("drag", () => circle.current?.setCenter(p.getPosition() ?? center));
        p.addListener("dragend", () => move(p.getPosition()));
        m.addListener("click", (e: google.maps.MapMouseEvent) => {
          if (!e.latLng) return;
          p.setPosition(e.latLng);
          move(e.latLng);
        });
      })
      .catch(() => alive && setError("The map could not load. Enter the position below."));
    return () => {
      alive = false;
    };
    // The map is made once; later changes are applied by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Position changed from outside (typed in, or "use my position").
  useEffect(() => {
    const ll = { lat: value.latitude, lng: value.longitude };
    const cur = pin.current?.getPosition();
    if (!pin.current || (cur && Math.abs(cur.lat() - ll.lat) < 1e-7 && Math.abs(cur.lng() - ll.lng) < 1e-7)) return;
    pin.current.setPosition(ll);
    circle.current?.setCenter(ll);
    map.current?.panTo(ll);
  }, [value.latitude, value.longitude]);

  useEffect(() => {
    circle.current?.setRadius(radiusM);
  }, [radiusM]);

  if (error) return <p className="text-sm text-muted-foreground rounded-xl border border-border p-3">{error}</p>;
  return <div ref={box} role="application" aria-label="Map. Drag the pin or tap the map to place the area." className={className ?? "h-64 w-full rounded-xl border border-border overflow-hidden"} />;
}

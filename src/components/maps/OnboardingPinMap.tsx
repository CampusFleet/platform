"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import { Stop, Route } from "@/lib/types";
import {
  Crosshair,
  Navigation,
  MapPin,
  ZoomIn,
  ZoomOut,
  Loader2,
  Footprints,
  Route as RouteIcon,
  Maximize2,
  Minimize2,
  Check,
  X,
} from "lucide-react";
import { OnboardingPinController } from "@/lib/maps/OnboardingPinController";
import { Button, cn, IconButton } from "@/components/ui";

export interface OnboardingPinMapProps {
  latitude: number;
  longitude: number;
  onLocationChange: (lat: number, lng: number) => void;
  assignedStop?: Stop | null;
  assignedRoute?: Route | null;
  allStops?: Stop[];
  walkingDistanceMeters?: number;
  walkingTimeMins?: number;
  height?: string;
  className?: string;
  zoom?: number;
}

export default function OnboardingPinMap({
  latitude,
  longitude,
  onLocationChange,
  assignedStop,
  assignedRoute,
  allStops = [],
  walkingDistanceMeters,
  walkingTimeMins,
  height = "430px",
  className = "",
  zoom = 15,
}: OnboardingPinMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<OnboardingPinController | null>(null);

  const [mapReady, setMapReady] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const onLocationChangeRef = useRef(onLocationChange);
  onLocationChangeRef.current = onLocationChange;

  // Initialize OOP Controller on Mount
  useEffect(() => {
    if (!containerRef.current || controllerRef.current) return;

    const controller = new OnboardingPinController({
      zoom,
      onLocationChange: (coords) => {
        onLocationChangeRef.current(coords.latitude, coords.longitude);
      },
    });

    const initLat = latitude && !isNaN(latitude) ? latitude : 29.220936;
    const initLng = longitude && !isNaN(longitude) ? longitude : 79.514496;

    controller
      .initialize(containerRef.current, { latitude: initLat, longitude: initLng })
      .then(() => {
        setMapReady(true);
        if (assignedRoute) {
          controller.setAssignedRoute(assignedRoute, allStops);
        }
        if (assignedStop) {
          controller.setPickupStop(assignedStop, walkingDistanceMeters, walkingTimeMins);
        }
      })
      .catch(console.error);

    controllerRef.current = controller;

    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, [zoom]);

  // Sync Home Pin coordinates when changed externally (e.g. from address search autocomplete)
  useEffect(() => {
    if (!controllerRef.current || !mapReady) return;
    if (latitude && longitude && !isNaN(latitude) && !isNaN(longitude)) {
      controllerRef.current.setHomePin({ latitude, longitude }, true);
    }
  }, [latitude, longitude, mapReady]);

  // Sync Assigned Route Corridor on the road
  useEffect(() => {
    if (!controllerRef.current || !mapReady) return;
    controllerRef.current.setAssignedRoute(assignedRoute, allStops);
  }, [assignedRoute, allStops, mapReady]);

  // Sync Assigned Pickup Stop & Pedestrian Walking Path
  useEffect(() => {
    if (!controllerRef.current || !mapReady) return;
    controllerRef.current.setPickupStop(assignedStop, walkingDistanceMeters, walkingTimeMins);
  }, [assignedStop, walkingDistanceMeters, walkingTimeMins, mapReady]);

  // Fullscreen toggle handler with instant Leaflet reflow
  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      setTimeout(() => {
        if (controllerRef.current) {
          controllerRef.current.invalidateSize();
          controllerRef.current.recenterOnHome();
        }
      }, 120);
      return next;
    });
  }, []);

  // Exit fullscreen on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isFullscreen) {
        setIsFullscreen(false);
        setTimeout(() => {
          controllerRef.current?.invalidateSize();
        }, 120);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  // Trigger Device GPS Locate
  const handleLocateMe = useCallback(async () => {
    if (!controllerRef.current || isLocatingGps) return;
    setIsLocatingGps(true);
    try {
      await controllerRef.current.locateCurrentDevice();
    } catch (err) {
      console.warn("Location error:", err);
    } finally {
      setIsLocatingGps(false);
    }
  }, [isLocatingGps]);

  // Recenter on current home pin
  const handleRecenter = useCallback(() => {
    if (!controllerRef.current) return;
    controllerRef.current.recenterOnHome();
  }, []);

  // Frame both Home and Boarding Stop in view
  const handleFitWalkView = useCallback(() => {
    if (!controllerRef.current) return;
    controllerRef.current.fitWalkingBounds();
  }, []);

  const controlsTop = isFullscreen ? "top-[4.75rem]" : "top-3";
  const walkMins = walkingTimeMins || (walkingDistanceMeters ? Math.round(walkingDistanceMeters / 80) : undefined);

  return (
    <div
      className={
        isFullscreen
          ? // z-[45]: above the app header (z-40), below sheets and toasts.
            "fixed inset-0 z-[45] w-full h-[100dvh] bg-background flex flex-col select-none"
          : `relative w-full rounded-none sm:rounded-2xl overflow-hidden border-y sm:border border-border bg-subtle select-none ${className}`
      }
      style={{ height: isFullscreen ? "100dvh" : height }}
    >
      {/* Map DOM Element */}
      <div ref={containerRef} className="w-full h-full z-0" />

      {/* Fullscreen header */}
      {isFullscreen && (
        <div className="absolute top-0 inset-x-0 z-20 bg-card border-b border-border px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 flex items-center justify-between gap-3 shadow-sm">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground truncate">Set your doorstep</h2>
            <p className="text-xs text-muted-foreground truncate">Tap the map or drag the pin.</p>
          </div>
          <Button variant="secondary" onClick={toggleFullscreen}>
            <X aria-hidden className="w-4 h-4" />
            Done
          </Button>
        </div>
      )}

      {/* Instruction and assigned route */}
      <div className={cn("absolute left-3 z-10 pointer-events-none flex flex-col items-start gap-2 max-w-[calc(100%-8.5rem)] sm:max-w-md", controlsTop)}>
        {!isFullscreen && (
          <div className="flex items-center gap-2 min-h-8 px-3 py-1 rounded-2xl bg-card border border-border text-xs font-medium text-foreground shadow-sm max-w-full">
            <MapPin aria-hidden className="w-4 h-4 text-primary shrink-0" />
            <span>Tap the map or drag the pin to set your doorstep</span>
          </div>
        )}

        {assignedRoute && (
          <div className="flex items-center gap-1.5 h-8 px-3 rounded-full bg-card border border-border text-xs font-medium text-foreground shadow-sm max-w-full">
            <RouteIcon aria-hidden className="w-4 h-4 text-primary shrink-0" />
            <span className="truncate">Route: {assignedRoute.name}</span>
          </div>
        )}
      </div>

      {/* Map controls (44 px, two columns so they fit) */}
      <div className={cn("absolute right-3 z-10 grid grid-cols-2 gap-2", controlsTop)}>
        <IconButton variant="secondary" className="shadow-sm" label="Centre on my pin" icon={<Crosshair className="w-5 h-5 text-success" />} onClick={handleRecenter} />
        <IconButton
          variant="secondary"
          className="shadow-sm"
          label={isFullscreen ? "Exit full screen" : "Full screen map"}
          icon={isFullscreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
          onClick={toggleFullscreen}
        />
        <IconButton variant="secondary" className="shadow-sm" label="Show walk to stop" icon={<Footprints className="w-5 h-5 text-success" />} onClick={handleFitWalkView} />
        <IconButton
          variant="secondary"
          className="shadow-sm"
          label={isLocatingGps ? "Finding your location" : "Use my current location"}
          aria-busy={isLocatingGps || undefined}
          disabled={isLocatingGps}
          icon={isLocatingGps ? <Loader2 className="w-5 h-5 animate-spin text-primary" /> : <Navigation className="w-5 h-5 text-primary" />}
          onClick={handleLocateMe}
        />
        <IconButton variant="secondary" className="shadow-sm" label="Zoom in" icon={<ZoomIn className="w-5 h-5" />} onClick={() => controllerRef.current?.zoomIn()} />
        <IconButton variant="secondary" className="shadow-sm" label="Zoom out" icon={<ZoomOut className="w-5 h-5" />} onClick={() => controllerRef.current?.zoomOut()} />
      </div>

      {/* Assigned boarding stop and walk */}
      {assignedStop && (
        <div
          className={cn(
            "absolute left-3 right-3 sm:right-auto z-10",
            isFullscreen ? "bottom-[calc(env(safe-area-inset-bottom)+5.5rem)]" : "bottom-3"
          )}
        >
          <div className="flex items-center gap-3 p-3 rounded-2xl bg-card border border-border shadow-sm text-foreground sm:max-w-md min-w-0">
            <div aria-hidden className="w-10 h-10 rounded-xl bg-success-soft text-success flex items-center justify-center shrink-0">
              <Footprints className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-muted-foreground">Your boarding stop</p>
              <p className="text-sm font-semibold truncate">{assignedStop.name}</p>
            </div>
            <div className="pl-3 border-l border-border text-right shrink-0">
              {walkingDistanceMeters !== undefined ? (
                <p className="text-sm font-bold tabular-nums">{walkingDistanceMeters} m</p>
              ) : (
                <p className="text-xs text-muted-foreground">Walk not set</p>
              )}
              {walkMins !== undefined && <p className="text-xs text-muted-foreground tabular-nums">about {walkMins} min walk</p>}
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen: confirm the pin */}
      {isFullscreen && (
        <div className="absolute bottom-[calc(env(safe-area-inset-bottom)+1rem)] inset-x-4 z-20 flex justify-center">
          <Button variant="success" size="lg" className="w-full max-w-sm shadow-sm" onClick={toggleFullscreen}>
            <Check aria-hidden className="w-5 h-5" />
            Confirm doorstep pin
          </Button>
        </div>
      )}
    </div>
  );
}

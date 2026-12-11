"use client";

import React, { useEffect, useRef, useState, useCallback, forwardRef, useImperativeHandle } from "react";
import {
  Crosshair,
  Footprints,
  Route as RouteIcon,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
  Radio,
  ArrowRight,
  Clock,
  BusFront,
  Navigation,
  X,
} from "lucide-react";
import { Stop, Route } from "@/lib/types";
import { CommuterCorridorController } from "@/lib/maps/CommuterCorridorController";
import { Button, buttonClasses, cn, IconButton, LinkButton } from "@/components/ui";

export interface CommuterCorridorMapHandle {
  recenterOnBus: () => void;
  recenterOnGps: () => void;
  recenterOnHome: () => void;
  recenterOnStop: (stop?: Stop | null) => void;
  recenterOnCoords: (coords: { latitude: number; longitude: number } | null, zoom?: number) => void;
  fitCorridorBounds: () => void;
  fitWalkingBounds: () => void;
  setTileTheme: (theme: "GOOGLE_STREETS" | "GOOGLE_HYBRID" | "CARTO_DARK") => void;
  invalidateSize: () => void;
}

export interface CommuterCorridorMapProps {
  homeCoords?: { latitude: number; longitude: number } | null;
  homeAddress?: string | null;
  assignedStop?: Stop | null;
  assignedRoute?: Route | null;
  allStops?: Stop[];
  walkingDistanceMeters?: number;
  walkingTimeMins?: number;
  busLocation?: any;
  busName?: string;
  isTelematicsLive?: boolean;
  deviceGpsCoords?: { latitude: number; longitude: number } | null;
  radarHref?: string;
  height?: string;
  className?: string;
  zoom?: number;
  tileTheme?: "GOOGLE_STREETS" | "GOOGLE_HYBRID" | "CARTO_DARK";
  hideInlineControls?: boolean;
  /** Crew / manager map of one bus: centre on the bus when its position arrives (else show the whole route). */
  focusBusOnLoad?: boolean;
  onStopClick?: (stop: Stop) => void;
}

/**
 * Calculates initial geographic bearing from point A to point B in degrees (0 - 360)
 */
function calculateBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

const CommuterCorridorMap = forwardRef<CommuterCorridorMapHandle, CommuterCorridorMapProps>(function CommuterCorridorMap({
  homeCoords,
  homeAddress,
  assignedStop,
  assignedRoute,
  allStops = [],
  walkingDistanceMeters,
  walkingTimeMins,
  busLocation,
  busName = "Campus Shuttle",
  isTelematicsLive = false,
  deviceGpsCoords,
  radarHref,
  height = "360px",
  className = "",
  zoom = 15,
  tileTheme = "GOOGLE_STREETS",
  hideInlineControls = false,
  focusBusOnLoad = false,
  onStopClick,
}: CommuterCorridorMapProps, ref) {
  const containerRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<CommuterCorridorController | null>(null);

  const [mapReady, setMapReady] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [userHeading, setUserHeading] = useState<number>(0);
  const [liveUserGps, setLiveUserGps] = useState<{ latitude: number; longitude: number } | null>(
    deviceGpsCoords || null
  );

  // Fallback initial center coordinates
  const initLat =
    homeCoords?.latitude && !isNaN(homeCoords.latitude)
      ? homeCoords.latitude
      : assignedStop?.latitude && !isNaN(assignedStop.latitude)
      ? assignedStop.latitude
      : 29.220936;

  const initLng =
    homeCoords?.longitude && !isNaN(homeCoords.longitude)
      ? homeCoords.longitude
      : assignedStop?.longitude && !isNaN(assignedStop.longitude)
      ? assignedStop.longitude
      : 79.514496;

  // Initialize Controller
  useEffect(() => {
    if (!containerRef.current || controllerRef.current) return;

    const controller = new CommuterCorridorController({
      zoom,
      tileTheme,
      onStopClick,
    });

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
        if (busLocation) {
          controller.setLiveBusLocation(busLocation, busName);
        }
      })
      .catch(console.error);

    controllerRef.current = controller;

    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, [zoom]);

  // Expose Imperative Methods to Parents (e.g. FullScreenLiveRadarView)
  useImperativeHandle(
    ref,
    () => ({
      recenterOnBus: () => controllerRef.current?.recenterOnBus(),
      recenterOnGps: () => controllerRef.current?.recenterOnGps(),
      recenterOnHome: () => controllerRef.current?.recenterOnHome(),
      recenterOnStop: (stop?: Stop | null) => controllerRef.current?.recenterOnStop(stop),
      recenterOnCoords: (coords, z) => controllerRef.current?.recenterOnCoords(coords, z),
      fitCorridorBounds: () => controllerRef.current?.fitCorridorBounds(),
      fitWalkingBounds: () => controllerRef.current?.fitWalkingBounds(),
      setTileTheme: (theme) => controllerRef.current?.setTileTheme(theme),
      invalidateSize: () => controllerRef.current?.invalidateSize(),
    }),
    []
  );

  // Sync Tile Theme
  useEffect(() => {
    if (!controllerRef.current || !mapReady || !tileTheme) return;
    controllerRef.current.setTileTheme(tileTheme);
  }, [tileTheme, mapReady]);

  // Sync Home Location
  useEffect(() => {
    if (!controllerRef.current || !mapReady) return;
    if (homeCoords && !isNaN(homeCoords.latitude) && !isNaN(homeCoords.longitude)) {
      controllerRef.current.setHomeLocation(homeCoords);
    }
  }, [homeCoords?.latitude, homeCoords?.longitude, mapReady]);

  // Sync Assigned Pickup Stop & Pedestrian Walking Path
  useEffect(() => {
    if (!controllerRef.current || !mapReady) return;
    controllerRef.current.setPickupStop(assignedStop ?? null, walkingDistanceMeters, walkingTimeMins);
  }, [assignedStop?.id, assignedStop?.latitude, assignedStop?.longitude, walkingDistanceMeters, walkingTimeMins, mapReady]);

  // Sync Assigned Transit Route Corridor
  useEffect(() => {
    if (!controllerRef.current || !mapReady) return;
    controllerRef.current.setAssignedRoute(assignedRoute ?? null, allStops);
  }, [assignedRoute?.id, allStops.length, mapReady]);

  // Sync Live Bus Location
  const busFocusRef = useRef<"none" | "route" | "bus">("none");
  useEffect(() => {
    if (!controllerRef.current || !mapReady) return;
    controllerRef.current.setLiveBusLocation(busLocation, busName);
    if (!focusBusOnLoad || busFocusRef.current === "bus") return;
    const hasBus = Number.isFinite(Number(busLocation?.latitude)) && Number.isFinite(Number(busLocation?.longitude)) && Boolean(busLocation);
    if (hasBus) {
      controllerRef.current.recenterOnBus();
      busFocusRef.current = "bus";
    } else if (busFocusRef.current === "none") {
      // No GPS yet: show the whole route instead of the default centre.
      const c = controllerRef.current;
      setTimeout(() => c.fitCorridorBounds(), 300);
      busFocusRef.current = "route";
    }
  }, [busLocation?.latitude, busLocation?.longitude, busLocation?.speedKmh, busLocation?.speed, busLocation?.headingDeg, busName, mapReady, focusBusOnLoad]);

  // ── 1. Live Geolocation Movement & Heading Watcher ──
  useEffect(() => {
    if (typeof window === "undefined" || !navigator.geolocation) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setLiveUserGps({ latitude: lat, longitude: lng });

        // If device is in motion, GPS heading is authentic and accurate
        if (pos.coords.heading !== null && !isNaN(pos.coords.heading) && (pos.coords.speed || 0) > 0.4) {
          setUserHeading(pos.coords.heading);
        }
      },
      (err) => {
        console.warn("[CommuterCorridorMap] GPS watch:", err);
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, []);

  // ── 2. Live Magnetometer & Compass Device Orientation (Heading) ──
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleOrientation = (e: any) => {
      let heading: number | null = null;
      if (e.webkitCompassHeading !== undefined && e.webkitCompassHeading !== null) {
        // iOS Safari Native Compass
        heading = e.webkitCompassHeading;
      } else if (e.alpha !== null && e.alpha !== undefined) {
        // Android Chrome Standard
        heading = (360 - e.alpha) % 360;
      }

      if (heading !== null && !isNaN(heading)) {
        setUserHeading(heading);
      }
    };

    const hasAbsolute = "ondeviceorientationabsolute" in window;
    if (hasAbsolute) {
      window.addEventListener("deviceorientationabsolute" as any, handleOrientation, true);
    } else {
      window.addEventListener("deviceorientation", handleOrientation, true);
    }

    return () => {
      window.removeEventListener("deviceorientationabsolute" as any, handleOrientation, true);
      window.removeEventListener("deviceorientation", handleOrientation, true);
    };
  }, []);

  // ── 3. Initial Facing Fallback: Point down the street toward the Assigned Boarding Stop ──
  useEffect(() => {
    if (userHeading === 0 && assignedStop) {
      const uLat = liveUserGps?.latitude || deviceGpsCoords?.latitude || homeCoords?.latitude;
      const uLng = liveUserGps?.longitude || deviceGpsCoords?.longitude || homeCoords?.longitude;
      if (uLat && uLng && assignedStop.latitude && assignedStop.longitude) {
        const initialBearing = calculateBearing(uLat, uLng, assignedStop.latitude, assignedStop.longitude);
        setUserHeading(initialBearing);
      }
    }
  }, [
    liveUserGps?.latitude,
    liveUserGps?.longitude,
    deviceGpsCoords?.latitude,
    deviceGpsCoords?.longitude,
    homeCoords?.latitude,
    homeCoords?.longitude,
    assignedStop?.id,
  ]);

  // ── 4. Sync Live User Navigation Arrow and Heading to Controller ──
  useEffect(() => {
    if (!controllerRef.current || !mapReady) return;
    const effectiveGps = liveUserGps || deviceGpsCoords || null;
    controllerRef.current.setDeviceGps(effectiveGps, userHeading);
  }, [
    liveUserGps?.latitude,
    liveUserGps?.longitude,
    deviceGpsCoords?.latitude,
    deviceGpsCoords?.longitude,
    userHeading,
    mapReady,
  ]);

  // Fullscreen toggle handler
  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      setTimeout(() => {
        if (controllerRef.current) {
          controllerRef.current.invalidateSize();
          controllerRef.current.fitWalkingBounds();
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

  // Camera Actions
  const handleRecenterLocation = useCallback(() => {
    if (liveUserGps || deviceGpsCoords) {
      controllerRef.current?.recenterOnGps();
    } else {
      controllerRef.current?.recenterOnHome();
    }
  }, [liveUserGps, deviceGpsCoords]);

  const handleFitWalkView = useCallback(() => {
    controllerRef.current?.fitWalkingBounds();
  }, []);

  const handleFocusBus = useCallback(() => {
    controllerRef.current?.recenterOnBus();
  }, []);

  const handleFitCorridor = useCallback(() => {
    controllerRef.current?.fitCorridorBounds();
  }, []);

  const hasWalkDistance = walkingDistanceMeters !== undefined && walkingDistanceMeters !== null;
  const walkMins = walkingTimeMins ?? (hasWalkDistance ? Math.max(1, Math.round((walkingDistanceMeters as number) / 80)) : undefined);

  // External Google Maps Walking Directions URL
  const directionsUrl =
    homeCoords && assignedStop
      ? `https://www.google.com/maps/dir/?api=1&origin=${homeCoords.latitude},${homeCoords.longitude}&destination=${assignedStop.latitude},${assignedStop.longitude}&travelmode=walking`
      : null;

  const controlsTop = isFullscreen ? "top-[4.75rem]" : "top-3";

  return (
    <div
      className={
        isFullscreen
          ? // z-[45]: above the app header (z-40), below sheets and toasts.
            "fixed inset-0 z-[45] w-full h-[100dvh] bg-background flex flex-col select-none"
          : `relative w-full rounded-2xl overflow-hidden border border-border bg-subtle shadow-sm select-none ${className}`
      }
      style={{ height: isFullscreen ? "100dvh" : height }}
    >
      {/* Map DOM Element */}
      <div ref={containerRef} className="w-full h-full z-0" />

      {/* Fullscreen header */}
      {isFullscreen && (
        <div className="absolute top-0 inset-x-0 z-20 bg-card border-b border-border px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 flex items-center justify-between gap-3 shadow-sm">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground truncate">Route map</h2>
            <p className="text-xs text-muted-foreground truncate">{assignedStop?.name ? `Boarding at ${assignedStop.name}` : "Your route and stop"}</p>
          </div>
          <Button variant="secondary" onClick={toggleFullscreen}>
            <X aria-hidden className="w-4 h-4" />
            Done
          </Button>
        </div>
      )}

      {/* ─── Inline Overlays (Hidden when embedded in dedicated FullScreenLiveRadarView) ─── */}
      {!hideInlineControls && (
        <>
          {/* Top-left: route, live status, radar shortcut */}
          <div className={cn("absolute left-3 z-10 flex flex-col items-start gap-2 max-w-[calc(100%-8.5rem)] sm:max-w-md", controlsTop)}>
            {assignedRoute && (
              <div className="flex items-center gap-1.5 h-8 px-3 rounded-full bg-card border border-border text-xs font-medium text-foreground shadow-sm max-w-full">
                <RouteIcon aria-hidden className="w-4 h-4 text-primary shrink-0" />
                <span className="truncate">Route: {assignedRoute.name}</span>
              </div>
            )}

            <div role="status" className="flex items-center gap-2 h-8 px-3 rounded-full bg-card border border-border text-xs font-medium text-foreground shadow-sm max-w-full">
              {isTelematicsLive ? (
                <span aria-hidden className="w-2 h-2 rounded-full bg-success shrink-0 animate-pulse motion-reduce:animate-none" />
              ) : (
                <Clock aria-hidden className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
              )}
              <span className="truncate">{isTelematicsLive ? "Live GPS" : "Scheduled times"}</span>
            </div>

            {radarHref && !isFullscreen && (
              <LinkButton href={radarHref} variant="primary" className="shadow-sm">
                <Radio aria-hidden className="w-4 h-4" />
                Full radar
                <ArrowRight aria-hidden className="w-4 h-4" />
              </LinkButton>
            )}
          </div>

          {/* Right: map controls (44 px, two columns so they fit a short map) */}
          <div className={cn("absolute right-3 z-10 grid grid-cols-2 gap-2", controlsTop)}>
            <IconButton
              variant="secondary"
              className="shadow-sm"
              label={liveUserGps || deviceGpsCoords ? "Centre on my location" : "Centre on home"}
              icon={<Crosshair className="w-5 h-5 text-success" />}
              onClick={handleRecenterLocation}
            />
            <IconButton variant="secondary" className="shadow-sm" label="Show walk to stop" icon={<Footprints className="w-5 h-5 text-success" />} onClick={handleFitWalkView} />
            {busLocation && (
              <IconButton variant="secondary" className="shadow-sm" label="Show the bus" icon={<BusFront className="w-5 h-5 text-primary" />} onClick={handleFocusBus} />
            )}
            <IconButton variant="secondary" className="shadow-sm" label="Show whole route" icon={<RouteIcon className="w-5 h-5 text-primary" />} onClick={handleFitCorridor} />
            <IconButton
              variant="secondary"
              className="shadow-sm"
              label={isFullscreen ? "Exit full screen" : "Full screen map"}
              icon={isFullscreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
              onClick={toggleFullscreen}
            />
            <IconButton variant="secondary" className="shadow-sm" label="Zoom in" icon={<ZoomIn className="w-5 h-5" />} onClick={() => controllerRef.current?.zoomIn()} />
            <IconButton variant="secondary" className="shadow-sm" label="Zoom out" icon={<ZoomOut className="w-5 h-5" />} onClick={() => controllerRef.current?.zoomOut()} />
          </div>

          {/* Bottom: assigned boarding stop and walk */}
          {assignedStop && (
            <div className="absolute bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] left-3 right-3 sm:right-auto z-10">
              <div className="flex items-center gap-3 p-3 rounded-2xl bg-card border border-border shadow-sm text-foreground sm:max-w-md min-w-0">
                <div aria-hidden className="w-10 h-10 rounded-xl bg-success-soft text-success flex items-center justify-center shrink-0">
                  <Footprints className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-muted-foreground">Your boarding stop</p>
                  <p className="text-sm font-semibold truncate">{assignedStop.name}</p>
                </div>
                <div className="pl-3 border-l border-border text-right shrink-0">
                  {hasWalkDistance ? (
                    <>
                      <p className="text-sm font-bold tabular-nums">{walkingDistanceMeters} m</p>
                      <p className="text-xs text-muted-foreground tabular-nums">about {walkMins} min walk</p>
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">Walk not set</p>
                  )}
                </div>
                {directionsUrl && (
                  <a
                    href={directionsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Walking directions in Google Maps (opens in a new tab)"
                    title="Walking directions in Google Maps"
                    className={buttonClasses({ variant: "secondary", className: "w-11 px-0 shrink-0" })}
                  >
                    <Navigation aria-hidden className="w-4 h-4 text-success" />
                  </a>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
});

export default CommuterCorridorMap;

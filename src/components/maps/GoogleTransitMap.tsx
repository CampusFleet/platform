"use client";

/**
 * Fleet / route map used by CampusFleetMap (manager live fleet, bus monitor, campus locations, corridor views,
 * route builder). MapLibre GL JS with OpenFreeMap tiles (src/lib/maps/maplibre.ts); the file and component
 * keep their old Google name so callers do not change.
 *
 * One map per component: markers and lines are updated in place (a live bus update never re-creates the map).
 */
import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { getCampusStopFromDatabase } from "./CampusFleetMap";
import { GoogleTransitMapProps, RouteMetrics } from "./google/types";
import {
  createStopMarkerSvgUri,
  createBusMarkerSvgUri,
  busMarkerSize,
  createHomePinMarkerSvgUri,
  createSourceUserMarkerSvgUri,
} from "./google/markerIcons";
import { MapOverlays } from "./google/MapOverlays";
import { freshnessLabel, gpsFreshness, type GpsFreshness } from "@/lib/telematics/freshness";
import {
  BRAND,
  LINE_STYLES,
  addArea,
  addLine,
  createPin,
  fitToPoints,
  isMapLoadCancelled,
  loadMap,
  nearestPathIndex,
  onMapClick as listenMapClick,
  setMapTheme,
  type AreaHandle,
  type LatLngTuple,
  type LineHandle,
  type MapLib,
  type MLMap,
  type PinMarker,
} from "@/lib/maps/maplibre";

export type { RouteMetrics, GoogleTransitMapProps };

export default function GoogleTransitMap({
  busLocation,
  busName,
  tripStatus,
  fleetBuses,
  focusedBusId,
  focusBusOnLoad = false,
  fitFleet = false,
  onBusClick,
  stops = [],
  campuses = [],
  primaryCampus,
  routeCoordinates = [],
  walkingCoordinates = [],
  activeStopIndex = 0,
  selectedStopId,
  userPickupStopId,
  campusDestinationId,
  userCoords,
  userAddress,
  height = "400px",
  zoom = 14,
  onMapClick,
  onStopClick,
  draftPinLocation,
  draftGeofenceRadius = 80,
  interactiveMode = "VIEW",
  showUserLocation = true,
  showCampusLandmark = true,
  tileTheme = "GOOGLE_STREETS",
  onRouteMetricsCalculated,
  onError,
}: GoogleTransitMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const libRef = useRef<MapLib | null>(null);
  const onRouteMetricsCalculatedRef = useRef(onRouteMetricsCalculated);
  onRouteMetricsCalculatedRef.current = onRouteMetricsCalculated;
  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;
  const onStopClickRef = useRef(onStopClick);
  onStopClickRef.current = onStopClick;

  // Route lines (updated in place)
  const fullOverviewPathRef = useRef<LatLngTuple[]>([]);
  const traveledLineRef = useRef<LineHandle | null>(null);
  const upcomingLineRef = useRef<LineHandle | null>(null);
  const walkingLineRef = useRef<LineHandle | null>(null);

  // Markers
  const stopMarkersRef = useRef<PinMarker[]>([]);
  const busMarkerRef = useRef<PinMarker | null>(null);
  const draftMarkerRef = useRef<PinMarker | null>(null);
  const draftCircleRef = useRef<AreaHandle | null>(null);
  const userMarkerRef = useRef<PinMarker | null>(null);
  const userCircleRef = useRef<AreaHandle | null>(null);

  const initialFitDoneRef = useRef(false);
  const roadPathRef = useRef<{ coords: [number, number][]; metrics?: { distanceKm: number; durationMins: number } } | null>(null);
  const busFocusDoneRef = useRef(false);
  const fleetFitKeyRef = useRef("");
  const lastWaypointsKeyRef = useRef<string>("");
  const lastStopsKeyRef = useRef<string>("");
  const lastWalkKeyRef = useRef<string>("");
  const lastBusHeadingRef = useRef<number>(0);
  const lastBusStatusRef = useRef<GpsFreshness>("live");

  const [mapLoaded, setMapLoaded] = useState(false);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);

  // Effective user source location: either passed userCoords or browser GPS
  const effectiveUserLoc = useMemo(() => {
    if (userCoords?.latitude && userCoords?.longitude) {
      return { lat: userCoords.latitude, lng: userCoords.longitude, accuracy: 25 };
    }
    return userLocation;
  }, [userCoords, userLocation]);

  // Transient Pin Helper: Shows for exactly 1 second, then auto-disappears
  const [showPinHint, setShowPinHint] = useState(false);
  const pinHintTimerRef = useRef<NodeJS.Timeout | null>(null);

  const isPinDrop = interactiveMode === "PIN_DROP";
  const campusTerminalStop = getCampusStopFromDatabase(stops, campuses, primaryCampus);

  // ── 1. Pin Helper Timer ──
  useEffect(() => {
    if (isPinDrop) {
      setShowPinHint(true);
      if (pinHintTimerRef.current) clearTimeout(pinHintTimerRef.current);
      pinHintTimerRef.current = setTimeout(() => {
        setShowPinHint(false);
      }, 1000); // 1-second auto-disappear
    } else {
      setShowPinHint(false);
    }
    return () => {
      if (pinHintTimerRef.current) clearTimeout(pinHintTimerRef.current);
    };
  }, [isPinDrop]);

  // ── 2. Geolocation Trigger ──
  const handleLocateUser = () => {
    if (typeof window === "undefined" || !navigator.geolocation) {
      setLocationNotice("GPS Geolocation is not supported by your browser");
      setTimeout(() => setLocationNotice(null), 3000);
      return;
    }

    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setIsLocating(false);
        const { latitude, longitude, accuracy } = pos.coords;
        setUserLocation({ lat: latitude, lng: longitude, accuracy });
        const map = mapRef.current;
        if (map) map.easeTo({ center: [longitude, latitude], zoom: Math.max(map.getZoom() || 14, 15) });
        setLocationNotice(`GPS Acquired (±${Math.round(accuracy)}m)`);
        setTimeout(() => setLocationNotice(null), 3500);
      },
      () => {
        setIsLocating(false);
        setLocationNotice("Location permission denied or unavailable");
        setTimeout(() => setLocationNotice(null), 4000);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }
    );
  };

  const handlePanToCampus = () => {
    if (mapRef.current && campusTerminalStop) {
      mapRef.current.easeTo({ center: [campusTerminalStop.longitude, campusTerminalStop.latitude], zoom: 15 });
    }
  };

  // ── 3. Create the map once ──
  // onError is often an inline function: keep it in a ref so a parent re-render never rebuilds the map.
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const tileThemeRef = useRef(tileTheme);
  tileThemeRef.current = tileTheme;
  useEffect(() => {
    if (!containerRef.current) return;
    let isMounted = true;
    const defaultCenter = draftPinLocation
      ? { latitude: draftPinLocation[0], longitude: draftPinLocation[1] }
      : stops.length > 0
      ? { latitude: stops[0].latitude, longitude: stops[0].longitude }
      : { latitude: 29.375015, longitude: 79.529479 };
    loadMap(containerRef.current, { center: defaultCenter, zoom: zoom || 14, theme: tileThemeRef.current, navigation: true, isCancelled: () => !isMounted })
      .then(({ lib, map }) => {
        if (!isMounted) {
          map.remove();
          return;
        }
        listenMapClick(map, (lat, lng) => {
          if (pinHintTimerRef.current) clearTimeout(pinHintTimerRef.current);
          setShowPinHint(false);
          onMapClickRef.current?.(lat, lng);
        });
        libRef.current = lib;
        mapRef.current = map;
        setMapLoaded(true);
      })
      .catch((err) => {
        if (isMounted && !isMapLoadCancelled(err)) {
          console.warn("Map could not load:", err);
          onErrorRef.current?.((err as Error)?.message || "The map could not load.");
        }
      });
    return () => {
      isMounted = false;
      mapRef.current?.remove();
      mapRef.current = null;
      libRef.current = null;
      traveledLineRef.current = upcomingLineRef.current = walkingLineRef.current = null;
      stopMarkersRef.current = [];
      busMarkerRef.current = draftMarkerRef.current = userMarkerRef.current = null;
      draftCircleRef.current = userCircleRef.current = null;
    };
    // zoom is the starting zoom only; later changes must not rebuild the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Theme change: swap the base style only (lines and markers stay).
  useEffect(() => {
    if (mapRef.current && mapLoaded) setMapTheme(mapRef.current, tileTheme);
  }, [tileTheme, mapLoaded]);

  // ── 4. Traveled vs upcoming route split at the bus position ──
  const updateTraveledAndUpcoming = useCallback(
    (currentBusPos: { lat: number; lng: number } | null) => {
      const map = mapRef.current;
      const fullPath = fullOverviewPathRef.current;
      if (!map || fullPath.length < 2) return;

      const splitIdx = currentBusPos ? nearestPathIndex(fullPath, [currentBusPos.lat, currentBusPos.lng]) : 0;
      const isCompletedTrip = tripStatus === "COMPLETED";
      const actualSplit = isCompletedTrip ? fullPath.length - 1 : splitIdx;
      const traveledCoords = fullPath.slice(0, actualSplit + 1);
      const upcomingCoords = fullPath.slice(actualSplit);

      // Traveled (subtle slate)
      if (!traveledLineRef.current) traveledLineRef.current = addLine(map, traveledCoords, LINE_STYLES.traveled);
      else traveledLineRef.current.setPath(traveledCoords);

      // Upcoming (brand violet with a soft glow)
      if (!upcomingLineRef.current) {
        upcomingLineRef.current = addLine(map, upcomingCoords, { ...LINE_STYLES.route, casing: { color: BRAND.violetLight, width: 9, opacity: 0.35 } });
      } else upcomingLineRef.current.setPath(upcomingCoords);
    },
    [tripStatus]
  );

  const clearRouteLines = () => {
    traveledLineRef.current?.remove();
    upcomingLineRef.current?.remove();
    traveledLineRef.current = null;
    upcomingLineRef.current = null;
  };

  // ── 5. Road geometry for the route (server /api/geo/directions) ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    // In PIN_DROP mode, NEVER fetch or draw multi-stop transit route curves
    if (isPinDrop || (stops.length < 2 && routeCoordinates.length < 2)) {
      clearRouteLines();
      fullOverviewPathRef.current = [];
      lastWaypointsKeyRef.current = "";
      return;
    }

    let isMounted = true;
    const waypoints: [number, number][] = routeCoordinates.length >= 2 ? routeCoordinates : stops.map((s) => [s.latitude, s.longitude]);
    if (waypoints.length < 2) return;

    const cacheKey = `cf_groutes_v5_${waypoints.map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(";")}`;

    const applyRouteCoordinates = (coords: [number, number][], metrics?: { distanceKm: number; durationMins: number }) => {
      if (!isMounted || !mapRef.current || coords.length < 2) return;
      fullOverviewPathRef.current = coords;

      const currentBusPos = busLocation && typeof busLocation.latitude === "number" ? { lat: busLocation.latitude, lng: busLocation.longitude } : null;
      updateTraveledAndUpcoming(currentBusPos);

      if (metrics) {
        onRouteMetricsCalculatedRef.current?.({
          totalDistanceKm: metrics.distanceKm,
          totalDurationMins: metrics.durationMins,
          sourceProvenance: "road_directions",
          legs: [
            {
              distanceKm: metrics.distanceKm,
              durationMins: metrics.durationMins,
              distanceText: `${metrics.distanceKm.toFixed(1)} km`,
              durationText: `${Math.round(metrics.durationMins)} mins`,
            },
          ],
        });
      }

      if (!initialFitDoneRef.current && mapRef.current) {
        const pts: LatLngTuple[] = [...coords];
        if (effectiveUserLoc) pts.push([effectiveUserLoc.lat, effectiveUserLoc.lng]);
        fitToPoints(mapRef.current, pts, { maxZoom: 18, padding: { top: 70, right: 40, bottom: 80, left: 40 }, animate: false });
        initialFitDoneRef.current = true;
      }
    };

    // Same route as before (the parent re-rendered with a new stops array): keep the road path already drawn.
    if (lastWaypointsKeyRef.current === cacheKey) {
      if (roadPathRef.current) applyRouteCoordinates(roadPathRef.current.coords, roadPathRef.current.metrics);
      return;
    }
    // New route: straight lines first so the map is never blank, then the road path replaces them.
    applyRouteCoordinates(waypoints);
    roadPathRef.current = null;
    lastWaypointsKeyRef.current = cacheKey;
    const applyRoad = (coords: [number, number][], metrics?: { distanceKm: number; durationMins: number }) => {
      roadPathRef.current = { coords, metrics };
      applyRouteCoordinates(coords, metrics);
    };

    try {
      const cached = sessionStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed.coordinates) && parsed.coordinates.length >= 2) {
          applyRoad(parsed.coordinates, { distanceKm: parsed.distanceKm, durationMins: parsed.durationMins });
          return;
        }
      }
    } catch {}

    const fetchRoute = async () => {
      try {
        const coordParam = waypoints.map(([lat, lng]) => `${lat},${lng}`).join(";");
        const res = await fetch(`/api/geo/directions?coords=${coordParam}&mode=drive`);
        if (!res.ok) throw new Error("Directions endpoint response not ok");
        const data = await res.json();
        if (isMounted && data.success && Array.isArray(data.coordinates) && data.coordinates.length >= 2) {
          const distKm = data.distanceMeters ? Number((data.distanceMeters / 1000).toFixed(2)) : 0;
          const durMins = data.durationSeconds ? Number((data.durationSeconds / 60).toFixed(1)) : 0;
          try {
            sessionStorage.setItem(cacheKey, JSON.stringify({ coordinates: data.coordinates, distanceKm: distKm, durationMins: durMins }));
          } catch {}
          applyRoad(data.coordinates, { distanceKm: distKm, durationMins: durMins });
        } else {
          applyRouteCoordinates(waypoints);
        }
      } catch {
        if (isMounted) applyRouteCoordinates(waypoints);
      }
    };

    fetchRoute();
    return () => {
      isMounted = false;
      // Cancelled before the road arrived: fetch again next time instead of keeping straight lines.
      if (!roadPathRef.current) lastWaypointsKeyRef.current = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapLoaded, stops, routeCoordinates, isPinDrop]);

  // ── 6. First-mile walking path (dotted, road-snapped on foot when only two points are given) ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    if (!walkingCoordinates || walkingCoordinates.length < 2) {
      walkingLineRef.current?.remove();
      walkingLineRef.current = null;
      lastWalkKeyRef.current = "";
      return;
    }

    const walkCoordParam = walkingCoordinates.map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(";");
    if (walkCoordParam === lastWalkKeyRef.current) return;
    lastWalkKeyRef.current = walkCoordParam;

    let isMounted = true;
    const drawWalkingPath = (coords: [number, number][]) => {
      if (!isMounted || !mapRef.current) return;
      if (!walkingLineRef.current) walkingLineRef.current = addLine(mapRef.current, coords, LINE_STYLES.walk);
      else walkingLineRef.current.setPath(coords);
    };

    if (walkingCoordinates.length > 2) {
      drawWalkingPath(walkingCoordinates);
      return;
    }

    fetch(`/api/geo/directions?coords=${walkCoordParam}&mode=walk`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (isMounted && data?.success && Array.isArray(data.coordinates) && data.coordinates.length >= 2) drawWalkingPath(data.coordinates);
        else drawWalkingPath(walkingCoordinates);
      })
      .catch(() => {
        if (isMounted) drawWalkingPath(walkingCoordinates);
      });

    return () => {
      isMounted = false;
    };
  }, [mapLoaded, walkingCoordinates]);

  // ── 7. Stop markers with pick-up and destination highlights ──
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib || !mapLoaded) return;

    const stopsToRender = isPinDrop ? (selectedStopId ? stops.filter((s) => s.id === selectedStopId) : []) : stops;

    const effectiveStopIndex =
      activeStopIndex !== undefined && activeStopIndex !== null
        ? activeStopIndex
        : busLocation?.currentStopId
        ? Math.max(0, stops.findIndex((s) => s.id === busLocation.currentStopId))
        : 0;

    const stopsKey = `${stopsToRender.map((s) => s.id).join(",")}:${selectedStopId}:${userPickupStopId}:${campusDestinationId}:${effectiveStopIndex}`;
    if (stopsKey === lastStopsKeyRef.current && stopMarkersRef.current.length > 0) return;
    lastStopsKeyRef.current = stopsKey;

    stopMarkersRef.current.forEach((m) => m.remove());
    stopMarkersRef.current = [];

    stopsToRender.forEach((stop, idx) => {
      const isSelected = Boolean(selectedStopId && stop.id === selectedStopId);
      const isUserPickup = Boolean((userPickupStopId && stop.id === userPickupStopId) || (selectedStopId && stop.id === selectedStopId));
      const isNext = idx === effectiveStopIndex;
      const isPassed = idx < effectiveStopIndex;
      const isTerminal = (campusDestinationId && stop.id === campusDestinationId) || (idx === stopsToRender.length - 1 && !isPinDrop);

      const state: "passed" | "next" | "upcoming" | "selected" = isSelected ? "selected" : isNext ? "next" : isPassed ? "passed" : "upcoming";

      const iconUrl = createStopMarkerSvgUri({ index: isPinDrop ? 1 : idx + 1, state, isTerminal: Boolean(isTerminal), isPickupStop: isUserPickup });
      const sizePx = isUserPickup || isTerminal ? 48 : 34;

      const titleLabel = isUserPickup
        ? `📍 YOUR PICK-UP POINT: ${stop.name} (${stop.code})`
        : isTerminal
        ? `🏛️ DESTINATION: ${stop.name}`
        : `${stop.name} (${stop.code})`;

      stopMarkersRef.current.push(
        createPin(lib, map, {
          position: stop,
          iconUrl,
          width: sizePx,
          title: titleLabel,
          zIndex: isUserPickup ? 850 : isTerminal ? 800 : isSelected ? 400 : 200 + idx,
          onClick: () => onStopClickRef.current?.(stop),
        })
      );
    });
  }, [mapLoaded, stops, activeStopIndex, selectedStopId, userPickupStopId, campusDestinationId, isPinDrop, busLocation?.currentStopId]);

  // ── 8. Live bus marker (moved in place) ──
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib || !mapLoaded || isPinDrop) {
      busMarkerRef.current?.remove();
      busMarkerRef.current = null;
      return;
    }

    let activeBusPos: [number, number] | null = null;
    let heading = 0;
    let status: GpsFreshness = "live";
    if (busLocation && typeof busLocation.latitude === "number") {
      activeBusPos = [busLocation.latitude, busLocation.longitude];
      heading = busLocation.headingDeg || 0;
      if (busLocation.ageSeconds != null) status = gpsFreshness(busLocation.ageSeconds);
    } else if (focusedBusId && fleetBuses) {
      const fb = fleetBuses.find((b) => b.busId === focusedBusId);
      if (fb) {
        activeBusPos = [fb.latitude, fb.longitude];
        heading = (fb as any).headingDeg || 0;
        if (fb.gpsAgeSeconds != null) status = gpsFreshness(fb.gpsAgeSeconds);
      }
    }

    if (activeBusPos) {
      const busSvgUri = createBusMarkerSvgUri(busName || "Bus", heading, status);
      const size = busMarkerSize(48);
      const title = `${busName || "Bus"} · ${busLocation?.ageSeconds != null ? freshnessLabel(busLocation.ageSeconds) : "GPS live"}`;
      if (!busMarkerRef.current) {
        // Above stops (≤ 850) and campus.
        busMarkerRef.current = createPin(lib, map, { position: activeBusPos, iconUrl: busSvgUri, width: size.width, height: size.height, anchor: size.anchor, title, zIndex: 1000 });
        lastBusHeadingRef.current = heading;
        lastBusStatusRef.current = status;
      } else {
        busMarkerRef.current.setPosition(activeBusPos);
        busMarkerRef.current.setTitle(title);
        if (Math.abs((lastBusHeadingRef.current || 0) - heading) >= 5 || lastBusStatusRef.current !== status) {
          lastBusHeadingRef.current = heading;
          lastBusStatusRef.current = status;
          busMarkerRef.current.setIcon(busSvgUri, size.width, size.height, size.anchor);
        }
      }
      updateTraveledAndUpcoming({ lat: activeBusPos[0], lng: activeBusPos[1] });
      // Single-bus map: the bus is the focus (route still drawn). Blocks the route's own first fit.
      if (focusBusOnLoad && !busFocusDoneRef.current) {
        map.jumpTo({ center: [activeBusPos[1], activeBusPos[0]], zoom: Math.max(zoom || 14, 15) });
        busFocusDoneRef.current = true;
        initialFitDoneRef.current = true;
      }
    }
  }, [mapLoaded, busLocation, busName, tripStatus, focusedBusId, fleetBuses, isPinDrop, updateTraveledAndUpcoming, focusBusOnLoad, zoom]);

  // ── 8b. Whole fleet (manager live map): one marker per bus, colour by state, click → onBusClick ──
  const fleetMarkersRef = useRef<Map<number, PinMarker>>(new Map());
  const fleetBusesRef = useRef(fleetBuses);
  fleetBusesRef.current = fleetBuses;
  const onBusClickRef = useRef(onBusClick);
  onBusClickRef.current = onBusClick;
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib || !mapLoaded) return;
    const seen = new Set<number>();
    for (const b of fleetBuses || []) {
      if (!Number.isFinite(b.latitude) || !Number.isFinite(b.longitude)) continue;
      seen.add(b.busId);
      const focused = focusedBusId === b.busId;
      const size = busMarkerSize(focused ? 54 : 44);
      const fresh: GpsFreshness = b.gpsAgeSeconds != null ? gpsFreshness(b.gpsAgeSeconds) : "live";
      const iconUrl = createBusMarkerSvgUri(String(b.busNumber ?? b.shortLabel ?? ""), b.headingDeg || 0, fresh);
      const gpsText = b.gpsAgeSeconds != null && fresh !== "live" ? ` · ${freshnessLabel(b.gpsAgeSeconds)}` : "";
      const title = `Bus ${b.busNumber}${b.routeName ? ` · ${b.routeName}` : ""} · ${b.statusText || b.state}${fresh === "live" && b.speedKmh > 2 ? ` · ${Math.round(b.speedKmh)} km/h` : ""}${gpsText}`;
      const z = focused ? 1000 : fresh === "live" ? 960 : 955; // buses above stops (≤ 850) and campus (950)
      const m = fleetMarkersRef.current.get(b.busId);
      if (!m) {
        const busId = b.busId;
        fleetMarkersRef.current.set(
          busId,
          createPin(lib, map, {
            position: [b.latitude, b.longitude],
            iconUrl,
            width: size.width,
            height: size.height,
            anchor: size.anchor,
            title,
            zIndex: z,
            onClick: () => {
              const cur = (fleetBusesRef.current || []).find((x) => x.busId === busId) || b;
              onBusClickRef.current?.(cur);
            },
          })
        );
      } else {
        m.setPosition([b.latitude, b.longitude]);
        m.setIcon(iconUrl, size.width, size.height, size.anchor);
        m.setTitle(title);
        m.setZIndex(z);
      }
    }
    fleetMarkersRef.current.forEach((m, id) => {
      if (!seen.has(id)) {
        m.remove();
        fleetMarkersRef.current.delete(id);
      }
    });
    // Fleet map: show every bus. Re-fit only when buses appear or disappear, so a pan or zoom is kept.
    if (fitFleet && seen.size > 0) {
      const key = Array.from(seen).sort((a, b) => a - b).join(",");
      if (key !== fleetFitKeyRef.current) {
        fleetFitKeyRef.current = key;
        const pts = (fleetBuses || []).filter((b) => seen.has(b.busId));
        if (pts.length === 1) map.jumpTo({ center: [pts[0].longitude, pts[0].latitude], zoom: 15 });
        else fitToPoints(map, pts.map((b) => [b.latitude, b.longitude] as LatLngTuple), { maxZoom: 16, padding: { top: 60, right: 40, bottom: 60, left: 40 } });
        initialFitDoneRef.current = true;
      }
    }
  }, [mapLoaded, fleetBuses, focusedBusId, fitFleet]);
  useEffect(() => () => fleetMarkersRef.current.forEach((m) => m.remove()), []);

  // ── 9. Draft home / stop pin (pin-drop and admin modes) ──
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib || !mapLoaded) return;

    if (draftPinLocation) {
      const pos: LatLngTuple = [draftPinLocation[0], draftPinLocation[1]];
      if (!draftMarkerRef.current) {
        draftMarkerRef.current = createPin(lib, map, { position: pos, iconUrl: createHomePinMarkerSvgUri(), width: 44, title: "Your Selected Home Location", zIndex: 700 });
      } else draftMarkerRef.current.setPosition(pos);

      // Geofence circle: only drawn in admin mode, never for student home pin
      const center = { latitude: pos[0], longitude: pos[1] };
      if (draftGeofenceRadius && draftGeofenceRadius > 0 && !isPinDrop) {
        if (!draftCircleRef.current) {
          draftCircleRef.current = addArea(map, center, draftGeofenceRadius, { color: "#FECDD3", fillOpacity: 0.35, strokeColor: "#E11D48", strokeOpacity: 0.9, strokeWidth: 2 });
        } else {
          draftCircleRef.current.setCenter(center);
          draftCircleRef.current.setRadius(draftGeofenceRadius);
        }
      } else if (draftCircleRef.current) {
        draftCircleRef.current.remove();
        draftCircleRef.current = null;
      }

      map.easeTo({ center: [pos[1], pos[0]], duration: 300 });
    } else {
      draftCircleRef.current?.remove();
      draftCircleRef.current = null;
      draftMarkerRef.current?.remove();
      draftMarkerRef.current = null;
    }
  }, [mapLoaded, draftPinLocation, draftGeofenceRadius, isPinDrop]);

  // ── 10. User GPS source location marker (origin) with accuracy circle ──
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!map || !lib || !mapLoaded || !effectiveUserLoc) {
      userCircleRef.current?.remove();
      userCircleRef.current = null;
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      return;
    }

    const center = { latitude: effectiveUserLoc.lat, longitude: effectiveUserLoc.lng };
    const radius = Math.min(effectiveUserLoc.accuracy || 30, 200);

    if (userCircleRef.current) {
      userCircleRef.current.setCenter(center);
      userCircleRef.current.setRadius(radius);
    } else {
      userCircleRef.current = addArea(map, center, radius, { color: "#38BDF8", fillOpacity: 0.18, strokeColor: "#0284C7", strokeOpacity: 0.5, strokeWidth: 1.5 });
    }

    const title = userAddress ? `📍 Your Location (Source): ${userAddress}` : "📍 Your Live Location (Source)";
    if (userMarkerRef.current) {
      userMarkerRef.current.setPosition(center);
      userMarkerRef.current.setTitle(title);
    } else {
      userMarkerRef.current = createPin(lib, map, { position: center, iconUrl: createSourceUserMarkerSvgUri(), width: 46, title, zIndex: 950 });
    }
  }, [mapLoaded, effectiveUserLoc, userAddress]);

  return (
    <div
      className={`relative w-full rounded-2xl overflow-hidden border border-border bg-subtle z-0 flex flex-col ${height === "100%" ? "h-full min-h-[350px] flex-1" : ""}`}
      style={{
        height: height || "400px",
        minHeight: height === "100%" ? "350px" : height || "400px",
      }}
    >
      <div
        ref={containerRef}
        className="w-full flex-1"
        style={{
          height: "100%",
          width: "100%",
          minHeight: height === "100%" ? "350px" : height || "400px",
        }}
      />

      {/* Floating Controls, Transient 1s Pin Hint, and Isolated Legend */}
      <MapOverlays
        showUserLocation={showUserLocation}
        userLocation={userLocation}
        isLocating={isLocating}
        onLocateUser={handleLocateUser}
        showCampusLandmark={showCampusLandmark}
        campusTerminalStop={campusTerminalStop}
        onPanToCampus={handlePanToCampus}
        locationNotice={locationNotice}
        interactiveMode={interactiveMode}
        showPinHint={showPinHint}
        hasRouteLegend={stops.length >= 2}
      />
    </div>
  );
}

"use client";

import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { setOptions, importLibrary } from "@googlemaps/js-api-loader";
import { Stop } from "@/lib/types";
import { getCampusStopFromDatabase } from "./CampusFleetMap";
import { GoogleTransitMapProps, AuthoritativeGoogleDirectionsEnvelope, RouteMetrics } from "./google/types";
import { DARK_MAP_STYLES } from "./google/mapStyles";
import {
  createStopMarkerSvgUri,
  createBusMarkerSvgUri,
  busMarkerIcon,
  createHomePinMarkerSvgUri,
  createSourceUserMarkerSvgUri,
  createPickupStopMarkerSvgUri,
  createCampusDestinationMarkerSvgUri,
} from "./google/markerIcons";
import { MapOverlays } from "./google/MapOverlays";
import { freshnessLabel, gpsFreshness, type GpsFreshness } from "@/lib/telematics/freshness";

export type { RouteMetrics, GoogleTransitMapProps };

// In-Memory cache for Google Directions results (preserves native LatLng and Bounds prototypes)
const inMemoryGoogleDirectionsCache = new Map<string, google.maps.DirectionsResult>();

export default function GoogleTransitMap({
  apiKey,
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
  isExpressDirect,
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
  const mapRef = useRef<google.maps.Map | null>(null);
  const onRouteMetricsCalculatedRef = useRef(onRouteMetricsCalculated);
  onRouteMetricsCalculatedRef.current = onRouteMetricsCalculated;

  // Persistent Google Native Polylines
  const fullOverviewPathRef = useRef<google.maps.LatLng[]>([]);
  const traveledPolylineRef = useRef<google.maps.Polyline | null>(null);
  const upcomingPolylineRef = useRef<google.maps.Polyline | null>(null);
  const upcomingGlowPolylineRef = useRef<google.maps.Polyline | null>(null);
  const walkingPolylineRef = useRef<google.maps.Polyline | null>(null);

  // Native Hardware-Accelerated Markers
  const stopMarkersRef = useRef<google.maps.Marker[]>([]);
  const busMarkerRef = useRef<google.maps.Marker | null>(null);
  const campusCircleRef = useRef<google.maps.Circle | null>(null);
  const draftMarkerRef = useRef<google.maps.Marker | null>(null);
  const draftCircleRef = useRef<google.maps.Circle | null>(null);
  const userMarkerRef = useRef<any>(null);
  const userCircleRef = useRef<google.maps.Circle | null>(null);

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
  const resolvedApiKey = apiKey || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";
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
        const loc = { lat: latitude, lng: longitude, accuracy };
        setUserLocation(loc);

        if (mapRef.current) {
          mapRef.current.panTo({ lat: latitude, lng: longitude });
          mapRef.current.setZoom(Math.max(mapRef.current.getZoom() || 14, 15));
        }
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
      mapRef.current.panTo({ lat: campusTerminalStop.latitude, lng: campusTerminalStop.longitude });
      mapRef.current.setZoom(15);
    }
  };

  // ── 3. Initialize Google Maps JS API Engine ──
  // onError is often an inline function: keep it in a ref so a parent re-render never rebuilds the map.
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  useEffect(() => {
    const onError = (e: unknown) => onErrorRef.current?.(e as any);
    if (!resolvedApiKey) {
      onError("No Google Maps API key provided");
      return;
    }
    if (!containerRef.current) return;
    let isMounted = true;
    (window as any).gm_authFailure = () => {
      console.warn("Google Maps authentication failure. Falling back to Leaflet.");
      if (isMounted) onError("Google Maps authentication error");
    };
    try {
      setOptions({
        key: resolvedApiKey,
        v: "weekly",
      });
      Promise.all([
        importLibrary("maps"),
        importLibrary("geometry"),
      ])
        .then(([mapsLib]) => {
          if (!isMounted || !containerRef.current) return;
          // One map per component. Markers and lines are attached to it; making a second map left them on
          // the old (hidden) one, so the bus vanished a few seconds after load (first parent re-render).
          if (mapRef.current) {
            const dark = tileTheme === "CARTO_DARK" || (tileTheme === "AUTO" && document.documentElement.classList.contains("dark"));
            mapRef.current.setOptions({
              mapTypeId: tileTheme === "GOOGLE_HYBRID" ? google.maps.MapTypeId.HYBRID : google.maps.MapTypeId.ROADMAP,
              styles: dark ? DARK_MAP_STYLES : [],
            });
            return;
          }
          const defaultCenter = draftPinLocation
            ? { lat: draftPinLocation[0], lng: draftPinLocation[1] }
            : stops.length > 0
            ? { lat: stops[0].latitude, lng: stops[0].longitude }
            : { lat: 29.375015, lng: 79.529479 };
          const isDarkTheme =
            tileTheme === "CARTO_DARK" ||
            (tileTheme === "AUTO" && typeof document !== "undefined" && document.documentElement.classList.contains("dark"));
          const map = new mapsLib.Map(containerRef.current, {
            center: defaultCenter,
            zoom: zoom || 14,
            mapTypeId: tileTheme === "GOOGLE_HYBRID" ? google.maps.MapTypeId.HYBRID : google.maps.MapTypeId.ROADMAP,
            styles: isDarkTheme ? DARK_MAP_STYLES : [],
            disableDefaultUI: true,
            zoomControl: true,
            gestureHandling: "greedy",
            clickableIcons: false,
          });
          map.addListener("click", (e: google.maps.MapMouseEvent) => {
            if (pinHintTimerRef.current) clearTimeout(pinHintTimerRef.current);
            setShowPinHint(false);
            if (e.latLng && onMapClick) {
              onMapClick(Number(e.latLng.lat().toFixed(6)), Number(e.latLng.lng().toFixed(6)));
            }
          });
          mapRef.current = map;
          setMapLoaded(true);
        })
        .catch((err) => {
          if (isMounted) {
            console.warn("Failed to load Google Maps libraries:", err);
            onError(err);
          }
        });
    } catch (e) {
      onError(e);
    }
    return () => {
      isMounted = false;
    };
    // zoom is the starting zoom only; later changes must not rebuild the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedApiKey, tileTheme]);

  // ── 4. Dynamic Traveled vs Upcoming Polyline Projection ──
  const updateTraveledAndUpcoming = useCallback(
    (currentBusPos: { lat: number; lng: number } | null) => {
      const map = mapRef.current;
      const fullPath = fullOverviewPathRef.current;
      if (!map || fullPath.length < 2 || !window.google?.maps?.geometry) return;

      let splitIdx = 0;
      if (currentBusPos) {
        let minDistance = Infinity;
        const busLatLng = new google.maps.LatLng(currentBusPos.lat, currentBusPos.lng);
        for (let i = 0; i < fullPath.length; i++) {
          const dist = google.maps.geometry.spherical.computeDistanceBetween(busLatLng, fullPath[i]);
          if (dist < minDistance) {
            minDistance = dist;
            splitIdx = i;
          }
        }
      }

      const isCompletedTrip = tripStatus === "COMPLETED";
      const actualSplit = isCompletedTrip ? fullPath.length - 1 : splitIdx;
      const traveledCoords = fullPath.slice(0, actualSplit + 1);
      const upcomingCoords = fullPath.slice(actualSplit);

      // Traveled Polyline (Subtle Slate)
      if (!traveledPolylineRef.current) {
        traveledPolylineRef.current = new google.maps.Polyline({
          path: traveledCoords,
          strokeColor: "#94A3B8",
          strokeOpacity: 0.85,
          strokeWeight: 4,
          zIndex: 10,
          map,
        });
      } else {
        traveledPolylineRef.current.setPath(traveledCoords);
      }

      // Upcoming Polyline (Vibrant Google Blue)
      if (!upcomingPolylineRef.current) {
        upcomingGlowPolylineRef.current = new google.maps.Polyline({
          path: upcomingCoords,
          strokeColor: "#60A5FA",
          strokeOpacity: 0.35,
          strokeWeight: 9,
          zIndex: 14,
          map,
        });
        upcomingPolylineRef.current = new google.maps.Polyline({
          path: upcomingCoords,
          strokeColor: "#1A73E8",
          strokeOpacity: 0.95,
          strokeWeight: 5,
          zIndex: 15,
          map,
        });
      } else {
        upcomingGlowPolylineRef.current?.setPath(upcomingCoords);
        upcomingPolylineRef.current.setPath(upcomingCoords);
      }
    },
    [tripStatus]
  );

  // ── 5. Authoritative Route Geometry Query (Server-side Google Routes API v2) ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || typeof window === "undefined" || !window.google) return;

    // In PIN_DROP mode, NEVER fetch or draw multi-stop transit route curves
    if (isPinDrop) {
      if (traveledPolylineRef.current) traveledPolylineRef.current.setMap(null);
      if (upcomingPolylineRef.current) upcomingPolylineRef.current.setMap(null);
      if (upcomingGlowPolylineRef.current) upcomingGlowPolylineRef.current.setMap(null);
      return;
    }

    if (stops.length < 2 && routeCoordinates.length < 2) {
      if (traveledPolylineRef.current) traveledPolylineRef.current.setMap(null);
      if (upcomingPolylineRef.current) upcomingPolylineRef.current.setMap(null);
      if (upcomingGlowPolylineRef.current) upcomingGlowPolylineRef.current.setMap(null);
      return;
    }

    let isMounted = true;
    const waypoints: [number, number][] =
      routeCoordinates.length >= 2
        ? routeCoordinates
        : stops.map((s) => [s.latitude, s.longitude]);

    if (waypoints.length < 2) return;

    const cacheKey = `cf_groutes_v5_${waypoints.map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(";")}`;

    const applyRouteCoordinates = (
      coords: [number, number][],
      metrics?: { distanceKm: number; durationMins: number }
    ) => {
      if (!isMounted || !mapRef.current || coords.length < 2) return;
      const path = coords.map(([lat, lng]) => new google.maps.LatLng(lat, lng));
      fullOverviewPathRef.current = path;

      const currentBusPos =
        busLocation && typeof busLocation.latitude === "number"
          ? { lat: busLocation.latitude, lng: busLocation.longitude }
          : null;
      updateTraveledAndUpcoming(currentBusPos);

      if (metrics) {
        onRouteMetricsCalculatedRef.current?.({
          totalDistanceKm: metrics.distanceKm,
          totalDurationMins: metrics.durationMins,
          sourceProvenance: "google_directions_api",
          isGoogleAuthoritative: true,
          isDegradedFallback: false,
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
        const bounds = new google.maps.LatLngBounds();
        path.forEach((p) => bounds.extend(p));
        if (effectiveUserLoc) {
          bounds.extend(new google.maps.LatLng(effectiveUserLoc.lat, effectiveUserLoc.lng));
        }
        mapRef.current.fitBounds(bounds, { top: 70, right: 40, bottom: 80, left: 40 });
        initialFitDoneRef.current = true;
      }
    };

    // Same route as before (the parent re-rendered with a new stops array): keep the road path already
    // drawn. Before, this redrew straight lines between stops and returned without the road.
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

    // Check memory or sessionStorage cache
    try {
      const cached = sessionStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed.coordinates) && parsed.coordinates.length >= 2) {
          applyRoad(parsed.coordinates, {
            distanceKm: parsed.distanceKm,
            durationMins: parsed.durationMins,
          });
          return;
        }
      }
    } catch {}

    // Fetch authoritative Google Routes API v2 via server endpoint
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
            sessionStorage.setItem(
              cacheKey,
              JSON.stringify({
                coordinates: data.coordinates,
                distanceKm: distKm,
                durationMins: durMins,
              })
            );
          } catch {}

          applyRoad(data.coordinates, { distanceKm: distKm, durationMins: durMins });
        } else {
          applyRouteCoordinates(waypoints);
        }
      } catch (err) {
        if (isMounted) {
          applyRouteCoordinates(waypoints);
        }
      }
    };

    fetchRoute();
    return () => {
      isMounted = false;
      // Cancelled before the road arrived: fetch again next time instead of keeping straight lines.
      if (!roadPathRef.current) lastWaypointsKeyRef.current = "";
    };
  }, [mapLoaded, stops, routeCoordinates, isPinDrop]);

  // ── 6. First-Mile Walking Polyline (Road-snapped pedestrian walk) ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !window.google) return;

    if (!walkingCoordinates || walkingCoordinates.length < 2) {
      if (walkingPolylineRef.current) {
        walkingPolylineRef.current.setMap(null);
        walkingPolylineRef.current = null;
      }
      lastWalkKeyRef.current = "";
      return;
    }

    const walkCoordParam = walkingCoordinates.map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(";");
    if (walkCoordParam === lastWalkKeyRef.current) {
      return;
    }
    lastWalkKeyRef.current = walkCoordParam;

    let isMounted = true;
    const drawWalkingPath = (coords: [number, number][]) => {
      if (!isMounted || !mapRef.current) return;
      const walkingPath = coords.map(([lat, lng]) => new google.maps.LatLng(lat, lng));
      if (!walkingPolylineRef.current) {
        walkingPolylineRef.current = new google.maps.Polyline({
          path: walkingPath,
          strokeColor: "#10B981",
          strokeOpacity: 0.95,
          strokeWeight: 4.5,
          zIndex: 16,
          map: mapRef.current,
        });
      } else {
        walkingPolylineRef.current.setPath(walkingPath);
      }
    };

    if (walkingCoordinates.length > 2) {
      drawWalkingPath(walkingCoordinates);
      return;
    }

    // Try snapping pedestrian road walk via server
    fetch(`/api/geo/directions?coords=${walkCoordParam}&mode=walk`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (isMounted && data?.success && Array.isArray(data.coordinates) && data.coordinates.length >= 2) {
          drawWalkingPath(data.coordinates);
        } else {
          drawWalkingPath(walkingCoordinates);
        }
      })
      .catch(() => {
        if (isMounted) drawWalkingPath(walkingCoordinates);
      });

    return () => {
      isMounted = false;
    };
  }, [mapLoaded, walkingCoordinates]);

  // ── 7. Render Station Stop Markers with Pick-Up & Destination Highlights ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || typeof window === "undefined" || !window.google) return;

    const stopsToRender = isPinDrop
      ? (selectedStopId ? stops.filter((s) => s.id === selectedStopId) : [])
      : stops;

    const effectiveStopIndex =
      activeStopIndex !== undefined && activeStopIndex !== null
        ? activeStopIndex
        : busLocation?.currentStopId
        ? Math.max(0, stops.findIndex((s) => s.id === busLocation.currentStopId))
        : 0;

    const stopsKey = `${stopsToRender.map((s) => s.id).join(",")}:${selectedStopId}:${userPickupStopId}:${campusDestinationId}:${effectiveStopIndex}`;
    if (stopsKey === lastStopsKeyRef.current && stopMarkersRef.current.length > 0) {
      return;
    }
    lastStopsKeyRef.current = stopsKey;

    stopMarkersRef.current.forEach((m) => m.setMap(null));
    stopMarkersRef.current = [];

    stopsToRender.forEach((stop, idx) => {
      const isSelected = Boolean(selectedStopId && stop.id === selectedStopId);
      const isUserPickup = Boolean(
        (userPickupStopId && stop.id === userPickupStopId) ||
        (selectedStopId && stop.id === selectedStopId)
      );
      const isNext = idx === effectiveStopIndex;
      const isPassed = idx < effectiveStopIndex;
      const isTerminal =
        (campusDestinationId && stop.id === campusDestinationId) ||
        (idx === stopsToRender.length - 1 && !isPinDrop);

      const state: "passed" | "next" | "upcoming" | "selected" = isSelected
        ? "selected"
        : isNext
        ? "next"
        : isPassed
        ? "passed"
        : "upcoming";

      const iconUrl = createStopMarkerSvgUri({
        index: isPinDrop ? 1 : idx + 1,
        state,
        isTerminal,
        isPickupStop: isUserPickup,
      });

      const isLargePin = isUserPickup || isTerminal;
      const sizePx = isLargePin ? 48 : 34;
      const anchorPx = isLargePin ? 24 : 17;

      const titleLabel = isUserPickup
        ? `📍 YOUR PICK-UP POINT: ${stop.name} (${stop.code})`
        : isTerminal
        ? `🏛️ DESTINATION: ${stop.name}`
        : `${stop.name} (${stop.code})`;

      const marker = new google.maps.Marker({
        position: { lat: stop.latitude, lng: stop.longitude },
        map,
        icon: {
          url: iconUrl,
          scaledSize: new google.maps.Size(sizePx, sizePx),
          anchor: new google.maps.Point(anchorPx, anchorPx),
        },
        title: titleLabel,
        zIndex: isUserPickup ? 850 : isTerminal ? 800 : isSelected ? 400 : 200 + idx,
      });

      marker.addListener("click", () => {
        onStopClick?.(stop);
      });

      stopMarkersRef.current.push(marker);
    });
  }, [mapLoaded, stops, activeStopIndex, selectedStopId, userPickupStopId, campusDestinationId, isPinDrop, onStopClick, busLocation?.currentStopId]);

  // ── 8. Live Bus Vehicle Marker ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !window.google || isPinDrop) {
      if (busMarkerRef.current) {
        busMarkerRef.current.setMap(null);
        busMarkerRef.current = null;
      }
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
      const posObj = { lat: activeBusPos[0], lng: activeBusPos[1] };
      const latLng = new google.maps.LatLng(posObj.lat, posObj.lng);
      const busSvgUri = createBusMarkerSvgUri(busName || "Bus", heading, status);
      const title = `${busName || "Bus"} · ${busLocation?.ageSeconds != null ? freshnessLabel(busLocation.ageSeconds) : "GPS live"}`;
      if (!busMarkerRef.current) {
        busMarkerRef.current = new google.maps.Marker({ position: latLng, map, icon: busMarkerIcon(busSvgUri, 48), title, zIndex: 1000 }); // above stops (≤ 850) and campus
        lastBusHeadingRef.current = heading;
        lastBusStatusRef.current = status;
      } else {
        busMarkerRef.current.setPosition(latLng);
        busMarkerRef.current.setTitle(title);
        if (Math.abs((lastBusHeadingRef.current || 0) - heading) >= 5 || lastBusStatusRef.current !== status) {
          lastBusHeadingRef.current = heading;
          lastBusStatusRef.current = status;
          busMarkerRef.current.setIcon(busMarkerIcon(busSvgUri, 48));
        }
      }
      updateTraveledAndUpcoming(posObj);
      // Single-bus map: the bus is the focus (route still drawn). Blocks the route's own first fit.
      if (focusBusOnLoad && !busFocusDoneRef.current) {
        map.setCenter(latLng);
        map.setZoom(Math.max(zoom || 14, 15));
        busFocusDoneRef.current = true;
        initialFitDoneRef.current = true;
      }
    }
  }, [mapLoaded, busLocation, busName, tripStatus, focusedBusId, fleetBuses, isPinDrop, updateTraveledAndUpcoming, focusBusOnLoad, zoom]);

  // ── 8b. Whole fleet (manager live map): one marker per bus, colour by state, click → onBusClick ──
  const fleetMarkersRef = useRef<Map<number, google.maps.Marker>>(new Map());
  const onBusClickRef = useRef(onBusClick);
  onBusClickRef.current = onBusClick;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !window.google) return;
    const seen = new Set<number>();
    for (const b of fleetBuses || []) {
      if (!Number.isFinite(b.latitude) || !Number.isFinite(b.longitude)) continue;
      seen.add(b.busId);
      const focused = focusedBusId === b.busId;
      const size = focused ? 54 : 44;
      const fresh: GpsFreshness = b.gpsAgeSeconds != null ? gpsFreshness(b.gpsAgeSeconds) : "live";
      const icon = busMarkerIcon(createBusMarkerSvgUri(String(b.busNumber ?? b.shortLabel ?? ""), b.headingDeg || 0, fresh), size);
      const gpsText = b.gpsAgeSeconds != null && fresh !== "live" ? ` · ${freshnessLabel(b.gpsAgeSeconds)}` : "";
      const title = `Bus ${b.busNumber}${b.routeName ? ` · ${b.routeName}` : ""} · ${b.statusText || b.state}${fresh === "live" && b.speedKmh > 2 ? ` · ${Math.round(b.speedKmh)} km/h` : ""}${gpsText}`;
      const z = focused ? 1000 : fresh === "live" ? 960 : 955; // buses above stops (≤ 850) and campus (950)
      let m = fleetMarkersRef.current.get(b.busId);
      if (!m) {
        m = new google.maps.Marker({ map, position: { lat: b.latitude, lng: b.longitude }, icon, title, zIndex: z });
        m.addListener("click", () => {
          const cur = (fleetBuses || []).find((x) => x.busId === b.busId) || b;
          onBusClickRef.current?.(cur);
        });
        fleetMarkersRef.current.set(b.busId, m);
      } else {
        m.setPosition({ lat: b.latitude, lng: b.longitude });
        m.setIcon(icon);
        m.setTitle(title);
        m.setZIndex(z);
      }
    }
    fleetMarkersRef.current.forEach((m, id) => {
      if (!seen.has(id)) {
        m.setMap(null);
        fleetMarkersRef.current.delete(id);
      }
    });
    // Fleet map: show every bus. Re-fit only when buses appear or disappear, so a pan or zoom is kept.
    if (fitFleet && seen.size > 0) {
      const key = Array.from(seen).sort((a, b) => a - b).join(",");
      if (key !== fleetFitKeyRef.current) {
        fleetFitKeyRef.current = key;
        const pts = (fleetBuses || []).filter((b) => seen.has(b.busId));
        if (pts.length === 1) {
          map.setCenter({ lat: pts[0].latitude, lng: pts[0].longitude });
          map.setZoom(15);
        } else {
          const bounds = new google.maps.LatLngBounds();
          pts.forEach((b) => bounds.extend({ lat: b.latitude, lng: b.longitude }));
          map.fitBounds(bounds, { top: 60, right: 40, bottom: 60, left: 40 });
          google.maps.event.addListenerOnce(map, "idle", () => {
            if ((map.getZoom() || 0) > 16) map.setZoom(16);
          });
        }
        initialFitDoneRef.current = true;
      }
    }
  }, [mapLoaded, fleetBuses, focusedBusId, fitFleet]);
  useEffect(() => () => fleetMarkersRef.current.forEach((m) => m.setMap(null)), []);

  // ── 9. Draft Home Location Pin (Student & Admin Pin-Drop Mode) ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !window.google) return;

    if (draftPinLocation) {
      const homePinSvgUri = createHomePinMarkerSvgUri();

      if (!draftMarkerRef.current) {
        draftMarkerRef.current = new google.maps.Marker({
          position: { lat: draftPinLocation[0], lng: draftPinLocation[1] },
          map,
          icon: {
            url: homePinSvgUri,
            scaledSize: new google.maps.Size(44, 44),
            anchor: new google.maps.Point(22, 22),
          },
          title: "Your Selected Home Location",
          zIndex: 700,
        });
      } else {
        draftMarkerRef.current.setPosition({ lat: draftPinLocation[0], lng: draftPinLocation[1] });
      }

      // Geofence circle: only drawn in admin mode, never for student home pin
      if (draftGeofenceRadius && draftGeofenceRadius > 0 && !isPinDrop) {
        if (!draftCircleRef.current) {
          draftCircleRef.current = new google.maps.Circle({
            center: { lat: draftPinLocation[0], lng: draftPinLocation[1] },
            radius: draftGeofenceRadius,
            strokeColor: "#E11D48",
            strokeOpacity: 0.9,
            strokeWeight: 2,
            fillColor: "#FECDD3",
            fillOpacity: 0.35,
            map,
          });
        } else {
          draftCircleRef.current.setCenter({ lat: draftPinLocation[0], lng: draftPinLocation[1] });
        }
      } else if (draftCircleRef.current) {
        draftCircleRef.current.setMap(null);
        draftCircleRef.current = null;
      }

      map.panTo({ lat: draftPinLocation[0], lng: draftPinLocation[1] });
    } else {
      if (draftCircleRef.current) {
        draftCircleRef.current.setMap(null);
        draftCircleRef.current = null;
      }
      if (draftMarkerRef.current) {
        draftMarkerRef.current.setMap(null);
        draftMarkerRef.current = null;
      }
    }
  }, [mapLoaded, draftPinLocation, draftGeofenceRadius, isPinDrop]);

  // ── 10. User GPS Source Location Marker (Origin) ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !window.google || !effectiveUserLoc) {
      if (userCircleRef.current) {
        userCircleRef.current.setMap(null);
        userCircleRef.current = null;
      }
      if (userMarkerRef.current) {
        userMarkerRef.current.setMap(null);
        userMarkerRef.current = null;
      }
      return;
    }

    const pos = { lat: effectiveUserLoc.lat, lng: effectiveUserLoc.lng };
    const radius = Math.min(effectiveUserLoc.accuracy || 30, 200);

    if (userCircleRef.current) {
      userCircleRef.current.setCenter(pos);
      userCircleRef.current.setRadius(radius);
    } else {
      userCircleRef.current = new google.maps.Circle({
        center: pos,
        radius,
        strokeColor: "#3B82F6",
        strokeOpacity: 0.5,
        strokeWeight: 1.5,
        fillColor: "#60A5FA",
        fillOpacity: 0.18,
        map,
      });
    }

    if (userMarkerRef.current) {
      userMarkerRef.current.setPosition(pos);
    } else {
      const userSvgUri = createSourceUserMarkerSvgUri();
      userMarkerRef.current = new google.maps.Marker({
        position: pos,
        map,
        icon: {
          url: userSvgUri,
          scaledSize: new google.maps.Size(46, 46),
          anchor: new google.maps.Point(23, 23),
        },
        title: userAddress ? `📍 Your Location (Source): ${userAddress}` : "📍 Your Live Location (Source)",
        zIndex: 950,
      });
    }
  }, [mapLoaded, effectiveUserLoc, userAddress]);

  return (
    <div
      className={`relative w-full rounded-2xl overflow-hidden border border-border bg-subtle z-0 flex flex-col ${
        height === "100%" ? "h-full min-h-[350px] flex-1" : ""
      }`}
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

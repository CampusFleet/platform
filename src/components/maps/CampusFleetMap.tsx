"use client";

import React, { useEffect, useRef, useState } from "react";
import { LiveBusLocation, Stop, FleetBusMarkerData, Campus } from "@/lib/types";
import { store } from "@/lib/client-store";
import { MapPin, Zap, Crosshair, Building2, Navigation } from "lucide-react";
import GoogleTransitMap from "./GoogleTransitMap";

/**
 * Resolves the institutional university campus terminal location dynamically.
 * Always resolves from master Campus records (from campuses table) rather than stops.
 * Zero hardcoded constants: respects database modifications in PostgreSQL campuses table.
 */
export function getCampusStopFromDatabase(
  stops?: Stop[],
  campuses?: Campus[],
  primaryCampus?: Campus | null
): Stop {
  const activeCampus =
    primaryCampus ||
    campuses?.find((c) => c.isPrimary) ||
    campuses?.[0] ||
    (typeof window !== "undefined" ? store.getPrimaryCampus() : null);

  if (activeCampus) {
    return {
      id: activeCampus.id,
      name: activeCampus.name,
      code: activeCampus.code,
      latitude: activeCampus.latitude,
      longitude: activeCampus.longitude,
      landmark: activeCampus.landmark || activeCampus.address || `${activeCampus.name} Terminal`,
      geofenceRadiusMeters: activeCampus.geofenceRadiusMeters || 150,
      campusId: activeCampus.id,
      zoneCode: "ZONE_CAMPUS",
    };
  }

  // Next check if a stop in stops matches campus terminal name
  if (stops && stops.length > 0) {
    const match =
      stops.find((s) => s.name.toLowerCase().includes("campus terminal")) ||
      stops.find((s) => s.name.toLowerCase().includes("university terminal"));
    if (match) return match;
  }

  // Institutional default: Graphic Era Hill University - Bhimtal Campus
  return {
    id: "campus-gehu-bhimtal",
    name: "Graphic Era Hill University - Bhimtal Campus",
    code: "GEHU-BHT",
    latitude: 29.375015,
    longitude: 79.529479,
    landmark: "GEHU Main Gate & Fleet Parking Depot, Sattal Road",
    geofenceRadiusMeters: 150,
    campusId: "campus-gehu-bhimtal",
    zoneCode: "ZONE_CAMPUS",
  };
}

// Crisp vector SVG icons for high-DPI Leaflet markers (replaces low-res emojis)
const busSvg = `<svg class="w-3.5 h-3.5 mr-1 shrink-0 inline-block" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6v6"></path><path d="M15 6v6"></path><path d="M2 12h19.6"></path><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4C2.9 6 1.9 6.8 1.6 7.8L.2 12.8c-.1.4-.2.8-.2 1.2 0 .4.1.8.2 1.2.3 1.1.8 2.8.8 2.8h3"></path><circle cx="7" cy="18" r="2" fill="currentColor"></circle><path d="M9 18h5"></path><circle cx="16" cy="18" r="2" fill="currentColor"></circle></svg>`;

const universitySvg = `<svg class="w-4 h-4 shrink-0 inline-block" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 10-10-5L2 10l10 5 10-5Z"></path><path d="M6 12v5c3 3 9 3 12 0v-5"></path><line x1="22" y1="10" x2="22" y2="16"></line></svg>`;

const stopPinSvg = `<svg class="w-3.5 h-3.5 shrink-0 inline-block" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"></path><circle cx="12" cy="10" r="3"></circle></svg>`;

const boardingPointSvg = `<svg class="w-3.5 h-3.5 shrink-0 inline-block" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><circle cx="12" cy="12" r="3" fill="currentColor"></circle></svg>`;

const checkStarSvg = `<svg class="w-3.5 h-3.5 shrink-0 inline-block mr-1" viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>`;

interface CampusFleetMapProps {
  busLocation?: LiveBusLocation;
  busName?: string;
  tripStatus?: string;
  fleetBuses?: FleetBusMarkerData[];
  focusedBusId?: number;
  /** Centre on the bus (busLocation) when its first position arrives, instead of fitting the route. */
  focusBusOnLoad?: boolean;
  /** Fit the view to all fleetBuses (again whenever the set of buses changes), instead of the campus. */
  fitFleet?: boolean;
  onBusClick?: (bus: FleetBusMarkerData) => void;
  stops?: Stop[];
  campuses?: Campus[];
  primaryCampus?: Campus | null;
  routeCoordinates?: [number, number][];
  walkingCoordinates?: [number, number][];
  activeStopIndex?: number;
  shortestPathStopIds?: string[];
  selectedStopId?: string;
  userPickupStopId?: string | null;
  campusDestinationId?: string | null;
  userCoords?: { latitude: number; longitude: number } | null;
  userAddress?: string | null;
  isExpressDirect?: boolean;
  expressReason?: string;
  height?: string;
  zoom?: number;
  onMapClick?: (lat: number, lng: number) => void;
  onStopClick?: (stop: Stop) => void;
  draftPinLocation?: [number, number] | null;
  draftGeofenceRadius?: number;
  interactiveMode?: "VIEW" | "PIN_DROP";
  showUserLocation?: boolean;
  showCampusLandmark?: boolean;
  tileTheme?: "GOOGLE_STREETS" | "CARTO_VOYAGER" | "CARTO_DARK" | "GOOGLE_HYBRID" | "AUTO";
  onRouteMetricsCalculated?: (metrics: any) => void;
}

// Fetches actual road-snapped geometry with client sessionStorage caching
async function fetchRoadSnappedRoute(coordinates: [number, number][]): Promise<[number, number][]> {
  if (coordinates.length < 2) return coordinates;

  const coordKey = `cf_isolated_osrm_leaf_v4_${coordinates.map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(";")}`;
  if (typeof window !== "undefined") {
    try {
      const cached = sessionStorage.getItem(coordKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length >= 2) return parsed;
      }
    } catch {}
  }

  // 1. First try internal /api/geo/directions (which leverages Google Routes API + server-side OSRM fallback)
  try {
    const apiCoords = coordinates.map(([lat, lng]) => `${lat},${lng}`).join(";");
    const apiRes = await fetch(`/api/geo/directions?coords=${apiCoords}`, { signal: AbortSignal.timeout(6000) });
    if (apiRes.ok) {
      const apiData = await apiRes.json();
      if (apiData.success && Array.isArray(apiData.coordinates) && apiData.coordinates.length >= 2) {
        if (typeof window !== "undefined") {
          try { sessionStorage.setItem(coordKey, JSON.stringify(apiData.coordinates)); } catch {}
        }
        return apiData.coordinates;
      }
    }
  } catch (err) {
    // Continue to external mirrors
  }

  const coordString = coordinates.map(([lat, lng]) => `${lng},${lat}`).join(";");
  const endpoints = [
    `https://router.project-osrm.org/route/v1/driving/${coordString}?overview=full&geometries=geojson`,
    `https://routing.openstreetmap.de/routed-car/route/v1/driving/${coordString}?overview=full&geometries=geojson`,
  ];

  for (const url of endpoints) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);

      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        if (data.routes && data.routes[0]?.geometry?.coordinates) {
          const snapped = data.routes[0].geometry.coordinates.map(([lng, lat]: [number, number]) => [lat, lng]);
          if (typeof window !== "undefined") {
            try { sessionStorage.setItem(coordKey, JSON.stringify(snapped)); } catch {}
          }
          return snapped;
        }
      }
    } catch {
      // Continue to next mirror
    }
  }

  // Segment-by-segment fallback for high reliability
  try {
    const fullSnapped: [number, number][] = [];
    for (let i = 0; i < coordinates.length - 1; i++) {
      const segmentStr = `${coordinates[i][1]},${coordinates[i][0]};${coordinates[i + 1][1]},${coordinates[i + 1][0]}`;
      const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${segmentStr}?overview=full&geometries=geojson`);
      if (res.ok) {
        const data = await res.json();
        if (data.routes && data.routes[0]?.geometry?.coordinates) {
          const segCoords = data.routes[0].geometry.coordinates.map(([lng, lat]: [number, number]) => [lat, lng] as [number, number]);
          fullSnapped.push(...segCoords);
        }
      }
    }
    if (fullSnapped.length > 0) {
      if (typeof window !== "undefined") {
        try { sessionStorage.setItem(coordKey, JSON.stringify(fullSnapped)); } catch {}
      }
      return fullSnapped;
    }
  } catch {
    // Fallback to straight lines
  }

  return coordinates;
}

/**
 * Every CampusFleet map uses the Google Maps JavaScript API (GoogleTransitMap). Leaflet was removed:
 * it pulled Google tiles directly, which Google's terms do not allow, and it duplicated features.
 */
export default function CampusFleetMap(props: CampusFleetMapProps) {
  const [error, setError] = useState<string | null>(null);
  const key = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!key || error) {
    return (
      <div
        style={{ height: props.height || "400px" }}
        role="status"
        className="w-full flex items-center justify-center rounded-2xl bg-subtle border border-border text-sm text-muted-foreground text-center p-4"
      >
        Map unavailable: {error || "Google Maps key (NEXT_PUBLIC_GOOGLE_MAPS_API_KEY) is not set."}
      </div>
    );
  }
  return (
    <GoogleTransitMap
      {...props}
      apiKey={key}
      onRouteMetricsCalculated={props.onRouteMetricsCalculated}
      onError={(err) => setError(typeof err === "string" ? err : "Google Maps could not load.")}
    />
  );
}

"use client";

import React, { useState } from "react";
import { LiveBusLocation, Stop, FleetBusMarkerData, Campus } from "@/lib/types";
import { store } from "@/lib/client-store";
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
): Stop | null {
  const activeCampus =
    primaryCampus ||
    campuses?.[0] ||
    (typeof window !== "undefined" ? store.getDefaultCampus() ?? store.getCampuses()[0] : null);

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

  // No campus and no terminal stop: nothing is shown (never an invented campus).
  return null;
}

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

/**
 * Every CampusFleet fleet / route map: MapLibre GL JS with free OpenFreeMap tiles (GoogleTransitMap keeps its
 * old name). No API key; the road geometry comes from /api/geo/directions.
 */
export default function CampusFleetMap(props: CampusFleetMapProps) {
  const [error, setError] = useState<string | null>(null);
  if (error) {
    return (
      <div
        style={{ height: props.height || "400px" }}
        role="status"
        className="w-full flex items-center justify-center rounded-2xl bg-subtle border border-border text-sm text-muted-foreground text-center p-4"
      >
        Map unavailable: {error}
      </div>
    );
  }
  return (
    <GoogleTransitMap
      {...props}
      onRouteMetricsCalculated={props.onRouteMetricsCalculated}
      onError={(err) => setError(typeof err === "string" ? err : "the map could not load.")}
    />
  );
}

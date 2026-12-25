import { LiveBusLocation, Stop, FleetBusMarkerData, Campus } from "@/lib/types";

/** Road distance / time of the drawn route (from /api/geo/directions). */
export interface RouteMetrics {
  totalDistanceKm: number;
  totalDurationMins: number;
  sourceProvenance: "road_directions";
  legs: {
    distanceKm: number;
    durationMins: number;
    distanceText: string;
    durationText: string;
  }[];
}

/** Props of the fleet / route map (MapLibre; the old Google name is kept so callers do not change). */
export interface GoogleTransitMapProps {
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
  userCoords?: { latitude: number; longitude: number } | null;
  userAddress?: string | null;
  userPickupStopId?: string | null;
  campusDestinationId?: string | null;
  /** GOOGLE_STREETS / CARTO_VOYAGER / AUTO follow the app theme, CARTO_DARK is dark, GOOGLE_HYBRID is the street map (no free satellite). */
  tileTheme?: "GOOGLE_STREETS" | "CARTO_VOYAGER" | "CARTO_DARK" | "GOOGLE_HYBRID" | "AUTO";
  onRouteMetricsCalculated?: (metrics: RouteMetrics) => void;
  onError?: (err: any) => void;
}


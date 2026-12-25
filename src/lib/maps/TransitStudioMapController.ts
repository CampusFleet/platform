/**
 * CampusFleet Object-Oriented Transit Studio Map Controller
 * Subclass of BaseMapController for Full-Screen Transit Planning & Corridor GIS
 * 
 * Standards & Design:
 * 1. Fixed Anchor 1: University Campus Terminal (Start)
 * 2. Fixed Anchor 2: Overnight Fleet Staging & Rest Depot (End)
 * 3. Intermediate Stops: Click map to place, drag to relocate, click to inspect & assign zones
 * 4. Commuter Demand Heatmap: Student home coordinates color-coded:
 *    - Green (#10B981): Walkable distance (<500m to nearest bus stop)
 *    - Amber (#F59E0B): Moderate walking distance (500m - 1000m)
 *    - Red (#EF4444): Underserved / long walk (>1000m - needs new stop nearby!)
 * 5. Multi-stop Road Snapping: /api/geo/directions road geometry (MapLibre GL JS map, see ./maplibre.ts)
 */

import { BaseMapController, MapCoordinates } from "./BaseMapController";
import { calculateHaversineDistanceKm } from "@/lib/eta-calculator";
import {
  BRAND,
  LINE_STYLES,
  addLine,
  addPointLayer,
  createInfoPopup,
  createPin,
  fitToPoints,
  isMapLoadCancelled,
  loadMap,
  onMapClick,
  openPopup,
  setMapTheme,
  showMapError,
  type LineHandle,
  type MapLib,
  type PinMarker,
  type PointLayerHandle,
} from "./maplibre";
import type { LatLngTuple } from "./road-path";
import type { Popup } from "maplibre-gl";
import { Campus, Stop, Student } from "@/lib/types";
import type { DemandCandidateStop, DemandScope } from "./demand-scope";
import { buildStudioPathPoints, escapeHtml, type RouteDirection } from "./corridor-stops";

export interface StudioCampusAnchor {
  id: string;
  name: string;
  code: string;
  latitude: number;
  longitude: number;
  landmark?: string;
}

export interface StudioRestZoneAnchor {
  id: string;
  name: string;
  code: string;
  latitude: number;
  longitude: number;
  landmark?: string;
  fleetCapacity?: number;
  campusId?: string;
}

export interface StudioStop {
  id: string;
  name: string;
  code: string;
  latitude: number;
  longitude: number;
  landmark?: string;
  zoneId?: string;
  zoneCode?: string;
  dwellMinutes?: number;
  order: number;
  isBusMergeStop?: boolean;
}

export interface CatalogStopAnchor {
  id: string;
  name: string;
  code: string;
  latitude: number;
  longitude: number;
  landmark?: string;
  zoneId?: string;
  zoneCode?: string;
  isBusMergeStop?: boolean;
  routeCount?: number;
}

export type StudioMapMode = "ADD_STOP" | "REORDER_CLICK" | "EDIT_PINS" | "INSPECT" | "VIEW";

export interface StudentDemandPoint {
  id: string;
  name: string;
  studentIdCode?: string;
  department?: string;
  semester?: string;
  latitude: number;
  longitude: number;
  walkDistanceMeters: number;
  walkStatus: "WALKABLE" | "MODERATE" | "UNDERSERVED";
  nearestStopName?: string;
  routeProximityMeters?: number;
  stopDistanceMeters?: number;
}

export interface TransitStudioMapConfig {
  zoom?: number;
  /** CARTO_DARK = dark street map; anything else = light. setDarkMode() switches later. */
  tileTheme?: "GOOGLE_STREETS" | "CARTO_DARK" | "GOOGLE_HYBRID";
  onStopClick?: (stop: StudioStop) => void;
  onCatalogStopClick?: (stop: CatalogStopAnchor) => void;
  onStopMoved?: (stopId: string, lat: number, lng: number) => void;
  onRestZoneClick?: (restZone: StudioRestZoneAnchor) => void;
  onRestZoneMoved?: (lat: number, lng: number) => void;
  onMapClickAddStop?: (lat: number, lng: number) => void;
  onDemandMetricsCalculated?: (metrics: {
    total: number;
    walkable: number;
    moderate: number;
    underserved: number;
    walkablePercent: number;
  }) => void;
  onRouteMetricsCalculated?: (metrics: { distanceKm: number | null; durationMins: number | null }) => void;
}

// Crisp inline SVGs for studio markers
function createCampusAnchorSvg(fillColor = "#059669", haloColor = "#047857"): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">
    <defs>
      <filter id="cs" x="-25%" y="-25%" width="150%" height="150%">
        <feDropShadow dx="0" dy="3" stdDeviation="3" flood-opacity="0.45"/>
      </filter>
    </defs>
    <circle cx="24" cy="24" r="22" fill="${haloColor}" fill-opacity="0.2"/>
    <circle cx="24" cy="24" r="17" fill="${fillColor}" stroke="#FFFFFF" stroke-width="2.5" filter="url(#cs)"/>
    <g transform="translate(13, 13) scale(0.9)" stroke="#FFFFFF" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>
    </g>
  </svg>`;
  return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg.trim());
}

function createRestZoneAnchorSvg(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">
    <defs>
      <filter id="rs" x="-25%" y="-25%" width="150%" height="150%">
        <feDropShadow dx="0" dy="3" stdDeviation="3" flood-opacity="0.45"/>
      </filter>
    </defs>
    <circle cx="24" cy="24" r="22" fill="#334155" fill-opacity="0.2"/>
    <circle cx="24" cy="24" r="17" fill="#475569" stroke="#FFFFFF" stroke-width="2.5" filter="url(#rs)"/>
    <g transform="translate(14, 14) scale(0.85)" stroke="#FFFFFF" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <path d="M19 17h2l.5-4h-3M4 17h16M5 17l-1.5-6h15M6 5h12a2 2 0 0 1 2 2v10H4V7a2 2 0 0 1 2-2zM9 17v2M15 17v2"/>
      <circle cx="7.5" cy="17.5" r="1.5" fill="#FFFFFF"/>
      <circle cx="16.5" cy="17.5" r="1.5" fill="#FFFFFF"/>
    </g>
  </svg>`;
  return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg.trim());
}

function createStudioStopMarkerSvg(order: number, zoneCode?: string, isSelected = false, isMergeStop = false): string {
  const zoneColor =
    zoneCode === "ZONE_A" ? "#059669" :
    zoneCode === "ZONE_B" ? "#0284C7" :
    zoneCode === "ZONE_C" ? "#7C3AED" :
    zoneCode === "ZONE_D" ? "#D97706" :
    BRAND.violet;

  const ringColor = isSelected ? "#F59E0B" : isMergeStop ? "#9333EA" : zoneColor;
  const strokeWidth = isSelected ? "3.5" : isMergeStop ? "3" : "2.5";
  const mergeHalo = isMergeStop ? `<circle cx="21" cy="21" r="20" fill="none" stroke="#A855F7" stroke-width="1.8" stroke-dasharray="3,3" opacity="0.85"/>` : "";
  const mergeBadge = isMergeStop ? `<circle cx="33" cy="9" r="6" fill="#9333EA" stroke="#FFFFFF" stroke-width="1.5"/><path d="M30.5 9H35.5M33 6.5L35.5 9L33 11.5" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>` : "";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="42" height="42" viewBox="0 0 42 42">
    <defs>
      <filter id="ss" x="-25%" y="-25%" width="150%" height="150%">
        <feDropShadow dx="0" dy="2.5" stdDeviation="2.5" flood-opacity="0.35"/>
      </filter>
    </defs>
    ${mergeHalo}
    <circle cx="21" cy="21" r="18" fill="none" stroke="${ringColor}" stroke-width="${strokeWidth}" opacity="0.9"/>
    <circle cx="21" cy="21" r="14" fill="${isMergeStop ? "#7E22CE" : zoneColor}" stroke="#FFFFFF" stroke-width="2" filter="url(#ss)"/>
    <text x="21" y="25" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-weight="900" font-size="12" fill="#FFFFFF">${order}</text>
    ${mergeBadge}
  </svg>`;
  return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg.trim());
}

function createCatalogStopMarkerSvg(zoneCode?: string): string {
  const accent =
    zoneCode === "ZONE_A" ? "#059669" :
    zoneCode === "ZONE_B" ? "#0284C7" :
    zoneCode === "ZONE_C" ? "#7C3AED" :
    zoneCode === "ZONE_D" ? "#D97706" :
    "#475569";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <circle cx="16" cy="16" r="12" fill="#FFFFFF" fill-opacity="0.95" stroke="${accent}" stroke-width="2.5"/>
    <path d="M16 11v10M11 16h10" stroke="${accent}" stroke-width="2.2" stroke-linecap="round"/>
  </svg>`;
  return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg.trim());
}

function createDemandDotSvg(status: "WALKABLE" | "MODERATE" | "UNDERSERVED"): string {
  const fill =
    status === "WALKABLE" ? "#10B981" :
    status === "MODERATE" ? "#F59E0B" :
    "#EF4444";

  const pulseRing =
    status === "UNDERSERVED" ? `<circle cx="12" cy="12" r="11" fill="none" stroke="#EF4444" stroke-width="1.8" opacity="0.6"/>` : "";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <defs>
      <filter id="ds" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="1.5" stdDeviation="1.5" flood-opacity="0.3"/>
      </filter>
    </defs>
    ${pulseRing}
    <circle cx="12" cy="12" r="7" fill="${fill}" stroke="#FFFFFF" stroke-width="2" filter="url(#ds)"/>
  </svg>`;
  return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg.trim());
}

const DEMAND_COLORS = { WALKABLE: "#10B981", MODERATE: "#F59E0B", UNDERSERVED: "#EF4444" } as const;

export class TransitStudioMapController extends BaseMapController {
  private lib: MapLib | null = null;
  private popup: Popup | null = null;

  // Anchors
  private campusAnchor: StudioCampusAnchor | null = null;
  private destinationCampusAnchor: StudioCampusAnchor | null = null;
  private restZoneAnchor: StudioRestZoneAnchor | null = null;
  private campusMarker: PinMarker | null = null;
  private destinationCampusMarker: PinMarker | null = null;
  private restZoneMarker: PinMarker | null = null;

  // Stops
  private studioStops: StudioStop[] = [];
  private stopMarkersMap = new Map<string, PinMarker>();
  private selectedStopId: string | null = null;
  private catalogStops: CatalogStopAnchor[] = [];
  private catalogMarkersMap = new Map<string, PinMarker>();
  private showCatalogStops = false;

  // Student Demand Layer (one GeoJSON circle layer)
  private demandPoints: StudentDemandPoint[] = [];
  private demandLayer: PointLayerHandle | null = null;
  private isDemandLayerVisible = true;
  /** "ROUTE": this route's stops only. "ALL": also the stops of every route of the campus. */
  private demandScope: DemandScope = "ROUTE";
  private networkDemandStops: DemandCandidateStop[] = [];

  // Road line (revenue corridor) & optional dashed depot deadhead leg
  private roadLine: LineHandle | null = null;
  private depotLegLine: LineHandle | null = null;
  private cachedRoadPath: LatLngTuple[] = [];
  private routeDirection: RouteDirection = "HOME_TO_CAMPUS";
  private showDepotLeg = true;
  private routeRequestId = 0;
  private routeAbortController: AbortController | null = null;

  // Studio Mode: ADD_STOP | REORDER_CLICK | EDIT_PINS | INSPECT | VIEW
  private studioMode: StudioMapMode = "VIEW";

  constructor(private config: TransitStudioMapConfig) {
    super({ zoom: config.zoom ?? 13 });
  }

  /**
   * Creates the map (street style in light or dark), the shared popup and the map tap handler.
   */
  public async initialize(container: HTMLElement, initialCoords: MapCoordinates): Promise<void> {
    this.container = container;
    try {
      const { lib, map } = await loadMap(container, {
        isCancelled: () => this.isDestroyed,
        center: initialCoords,
        zoom: this.options.zoom ?? 13,
        theme: this.config.tileTheme === "CARTO_DARK" ? "dark" : "light",
        navigation: true,
      });
      if (this.isDestroyed || !this.container) {
        map.remove();
        return;
      }
      this.lib = lib;
      this.mapInstance = map;
    } catch (e) {
      if (this.isDestroyed || isMapLoadCancelled(e)) return;
      showMapError(container, (e as Error).message);
      throw e;
    }
    const lib = this.lib!;
    const map = this.mapInstance!;
    this.popup = createInfoPopup(lib, map, { maxWidth: "320px", closeOnMapClick: false });
    this.demandLayer = addPointLayer(map, 4);
    this.demandLayer.setVisible(this.isDemandLayerVisible);

    // One tap handler (markers are ignored by onMapClick): a student dot opens its card, ADD_STOP adds a stop,
    // anything else closes the card.
    onMapClick(map, (lat, lng, e) => {
      const hit = this.isDemandLayerVisible && this.demandLayer ? map.queryRenderedFeatures(e.point, { layers: [this.demandLayer.layerId] }) : [];
      const id = hit[0]?.properties?.id;
      const student = id ? this.demandPoints.find((p) => p.id === id) : undefined;
      if (student) {
        this.showDemandCard(student);
        return;
      }
      if (this.studioMode === "ADD_STOP") {
        this.config.onMapClickAddStop?.(lat, lng);
      } else {
        this.popup?.remove();
      }
    });
    map.on("mouseenter", this.demandLayer.layerId, () => {
      if (this.studioMode !== "ADD_STOP") map.getCanvasContainer().style.cursor = "pointer";
    });
    map.on("mouseleave", this.demandLayer.layerId, () => this.updateMapCursor());

    this.updateMapCursor();
  }

  /**
   * Returns current map center coordinates
   */
  public getCenter(): { lat: number; lng: number } | null {
    if (this.mapInstance) {
      const c = this.mapInstance.getCenter();
      return { lat: Number(c.lat.toFixed(6)), lng: Number(c.lng.toFixed(6)) };
    }
    if (this.campusAnchor) {
      return { lat: this.campusAnchor.latitude, lng: this.campusAnchor.longitude };
    }
    return null;
  }

  /**
   * Sets the Fixed Campus Anchor (Corridor Origin)
   */
  public setCampusAnchor(campus: StudioCampusAnchor): void {
    if (this.isDestroyed || !this.mapInstance || !this.lib) return;
    this.campusAnchor = campus;

    this.campusMarker?.remove();
    this.campusMarker = null;
    this.destinationCampusMarker?.remove();
    this.destinationCampusMarker = null;

    this.campusMarker = createPin(this.lib, this.mapInstance, {
      position: campus,
      iconUrl: createCampusAnchorSvg(),
      width: 46,
      title: `${campus.name} (University Campus Terminal)`,
      zIndex: 100,
      onClick: () =>
        this.showInfoWindow(
          [campus.latitude, campus.longitude],
          `<div style="font-family: Inter, sans-serif; padding: 4px; color: #111827;">
          <div style="font-size: 12px; font-weight: 800; color: #059669; text-transform: uppercase;">Campus Terminal (Fixed Anchor)</div>
          <div style="font-size: 13px; font-weight: 800; color: #111827; margin-top: 2px;">${escapeHtml(campus.name)}</div>
          <div style="font-size: 12px; color: #6B7280; margin-top: 2px;">Code: ${escapeHtml(campus.code)} • ${escapeHtml(campus.landmark || "Fleet Hub")}</div>
        </div>`
        ),
    });

    this.renderCatalogStopMarkers();
    this.recalculateRoutePath();
    this.recalculateDemandWalkability();
  }

  /**
   * Sets the optional Destination Campus Anchor for inter-campus routes.
   */
  public setDestinationCampusAnchor(campus: StudioCampusAnchor | null): void {
    if (this.isDestroyed || !this.mapInstance || !this.lib) return;
    this.destinationCampusAnchor = campus ? { ...campus } : null;

    this.destinationCampusMarker?.remove();
    this.destinationCampusMarker = null;

    if (!this.destinationCampusAnchor) {
      this.recalculateRoutePath();
      return;
    }

    const dest = this.destinationCampusAnchor;
    this.destinationCampusMarker = createPin(this.lib, this.mapInstance, {
      position: dest,
      iconUrl: createCampusAnchorSvg("#7C3AED", "#6D28D9"),
      width: 46,
      title: `${dest.name} (Destination Campus)`,
      zIndex: 100,
      onClick: () =>
        this.showInfoWindow(
          [dest.latitude, dest.longitude],
          `<div style="font-family: Inter, sans-serif; padding: 4px; color: #111827;">
          <div style="font-size: 12px; font-weight: 800; color: #7C3AED; text-transform: uppercase;">Destination Campus</div>
          <div style="font-size: 13px; font-weight: 800; color: #111827; margin-top: 2px;">${escapeHtml(dest.name)}</div>
          <div style="font-size: 12px; color: #6B7280; margin-top: 2px;">Code: ${escapeHtml(dest.code)} • ${escapeHtml(dest.landmark || "Fleet Hub")}</div>
        </div>`
        ),
    });

    this.recalculateRoutePath();
  }

  /**
   * Sets the corridor direction so revenue line and deadhead leg orient accurately.
   */
  public setRouteDirection(direction: RouteDirection): void {
    if (this.routeDirection === direction) return;
    this.routeDirection = direction;
    this.recalculateRoutePath();
  }

  /**
   * Shows or hides the dashed depot deadhead leg (never counted in revenue km/min).
   */
  public setShowDepotLeg(visible: boolean): void {
    if (this.showDepotLeg === visible) return;
    this.showDepotLeg = visible;
    if (!visible && this.depotLegLine) {
      this.clearDepotLegPolyline();
      return;
    }
    this.recalculateRoutePath();
  }

  /**
   * Sets the optional Rest Zone / Depot Anchor (drawn as a separate dashed deadhead leg, never mixed into revenue km/min).
   * Pass null to clear when no depot is assigned to the route.
   */
  public setRestZoneAnchor(restZone: StudioRestZoneAnchor | null): void {
    if (this.isDestroyed || !this.mapInstance || !this.lib) return;
    this.restZoneAnchor = restZone ? { ...restZone } : null;

    this.restZoneMarker?.remove();
    this.restZoneMarker = null;
    if (!this.restZoneAnchor) {
      this.clearDepotLegPolyline();
      this.recalculateRoutePath();
      return;
    }

    const activeDepot = this.restZoneAnchor;
    const marker = createPin(this.lib, this.mapInstance, {
      position: activeDepot,
      iconUrl: createRestZoneAnchorSvg(),
      width: 46,
      title: `${activeDepot.name} (Overnight Depot)`,
      draggable: this.studioMode === "EDIT_PINS",
      zIndex: 100,
      onClick: () => {
        if (this.config.onRestZoneClick) {
          this.config.onRestZoneClick({ ...activeDepot });
        } else {
          const capLabel = activeDepot.fleetCapacity ? `${escapeHtml(activeDepot.fleetCapacity)} Vehicles` : "Capacity not set";
          const p = marker.getPosition();
          this.showInfoWindow(
            [p.latitude, p.longitude],
            `<div style="font-family: Inter, -apple-system, sans-serif; padding: 4px; color: #111827;">
            <div style="font-size: 12px; font-weight: 800; color: #475569; text-transform: uppercase;">Overnight Depot (Deadhead Anchor)</div>
            <div style="font-size: 13px; font-weight: 800; color: #111827; margin-top: 2px;">${escapeHtml(activeDepot.name)}</div>
            <div style="font-size: 12px; color: #6B7280; margin-top: 2px;">${capLabel} • ${escapeHtml(activeDepot.landmark || "Overnight Depot")}</div>
            <div style="margin-top: 4px; font-size: 12px; color: #6D28D9; font-weight: 600;">Turn on Move pins to relocate depot</div>
          </div>`
          );
        }
      },
      onDragEnd: (c) => {
        this.restZoneAnchor = { ...activeDepot, latitude: c.latitude, longitude: c.longitude };
        this.config.onRestZoneMoved?.(c.latitude, c.longitude);
        this.recalculateRoutePath();
      },
    });

    this.restZoneMarker = marker;
    this.recalculateRoutePath();
  }

  /**
   * Updates all intermediate corridor stops
   */
  public setStops(stops: StudioStop[], selectedStopId?: string | null): void {
    if (this.isDestroyed || !this.mapInstance || !this.lib) return;
    const lib = this.lib;
    const map = this.mapInstance;

    this.studioStops = [...stops].sort((a, b) => a.order - b.order).map((s) => ({ ...s }));
    this.selectedStopId = selectedStopId || null;

    // Remove existing markers
    this.stopMarkersMap.forEach((marker) => marker.remove());
    this.stopMarkersMap.clear();

    const isDraggable = this.studioMode === "EDIT_PINS";

    // Create fresh markers (draggable only when Move pins is active)
    this.studioStops.forEach((stop, idx) => {
      const isSelected = stop.id === this.selectedStopId;
      const marker = createPin(lib, map, {
        position: stop,
        iconUrl: createStudioStopMarkerSvg(idx + 1, stop.zoneCode, isSelected, Boolean(stop.isBusMergeStop)),
        width: 40,
        title: `${idx + 1}. ${stop.name}`,
        draggable: isDraggable,
        zIndex: isSelected ? 90 : 50,
        // Stop Click -> Inspector (or the next number in REORDER_CLICK)
        onClick: () => this.config.onStopClick?.({ ...stop }),
        // Stop Drag End -> Relocate Stop on Road (never mutates external prop objects)
        onDragEnd: (c) => {
          this.studioStops = this.studioStops.map((s) => (s.id === stop.id ? { ...s, latitude: c.latitude, longitude: c.longitude } : s));
          this.config.onStopMoved?.(stop.id, c.latitude, c.longitude);
          this.recalculateRoutePath();
          this.recalculateDemandWalkability();
        },
      });
      this.stopMarkersMap.set(stop.id, marker);
    });

    this.renderCatalogStopMarkers();
    this.recalculateRoutePath();
    this.recalculateDemandWalkability();
  }

  /**
   * Sets reusable campus catalog stops and optionally toggles their visibility on the map.
   */
  public setCatalogStops(catalog: CatalogStopAnchor[], visible?: boolean): void {
    this.catalogStops = catalog || [];
    if (visible !== undefined) this.showCatalogStops = visible;
    this.renderCatalogStopMarkers();
  }

  public setCatalogStopsVisible(visible: boolean): void {
    this.showCatalogStops = visible;
    this.renderCatalogStopMarkers();
  }

  private renderCatalogStopMarkers(): void {
    if (this.isDestroyed || !this.mapInstance || !this.lib) return;
    this.catalogMarkersMap.forEach((m) => m.remove());
    this.catalogMarkersMap.clear();
    if (!this.showCatalogStops) return;

    const assignedIds = new Set(this.studioStops.map((s) => s.id));
    for (const stop of this.catalogStops) {
      if (assignedIds.has(stop.id)) continue;
      if (!Number.isFinite(stop.latitude) || !Number.isFinite(stop.longitude)) continue;
      const routeHint = stop.routeCount ? ` · Used on ${stop.routeCount} route${stop.routeCount === 1 ? "" : "s"}` : " · Unused stop";
      const marker = createPin(this.lib, this.mapInstance, {
        position: stop,
        iconUrl: createCatalogStopMarkerSvg(stop.zoneCode),
        width: 28,
        title: `${stop.name}${routeHint} (Click to add)`,
        zIndex: 35,
        onClick: () => this.config.onCatalogStopClick?.({ ...stop }),
      });
      this.catalogMarkersMap.set(stop.id, marker);
    }
  }

  /**
   * Sets commuter students for the spatial demand layer
   */
  public setDemandStudents(students: Student[]): void {
    if (this.isDestroyed || !this.mapInstance || !this.lib) return;

    // Filter strictly for authentic commuter students — exclude conductors, drivers, teachers, staff, or crew
    const commuterStudents = (students || []).filter((s) => {
      const id = (s.id || "").toLowerCase();
      const name = (s.fullName || (s as any).name || "").toLowerCase();
      const email = (s.email || "").toLowerCase();

      if (id.startsWith("stud-usr-cnd-") || id.startsWith("stud-usr-drv-") || id.startsWith("stud-user-teacher-")) return false;
      if (name.includes("(conductor") || name.includes("(driver") || name.includes("(bus ") || name.includes("tempo shuttle")) return false;
      if (name.startsWith("prof.") || name.startsWith("dr.")) return false;
      if (email.startsWith("conductor.") || email.startsWith("driver.")) return false;

      return true;
    });

    // Only students with a real home pin are drawn (none are placed at made-up spots); missing details stay empty.
    this.demandPoints = commuterStudents
      .filter((s) => Number.isFinite(Number(s.homeLatitude)) && Number.isFinite(Number(s.homeLongitude)) && Number(s.homeLatitude) !== 0)
      .map((s) => ({
        id: s.id,
        name: s.fullName || "Name not set",
        studentIdCode: s.studentIdCode || "",
        department: s.department || "",
        semester: s.semester ? `Sem ${s.semester}` : "",
        latitude: Number(s.homeLatitude),
        longitude: Number(s.homeLongitude),
        walkDistanceMeters: 0,
        walkStatus: "WALKABLE",
      }));

    this.recalculateDemandWalkability();
  }

  /**
   * Switches the Students layer between this route and all routes of the campus.
   * `networkStops` are the other routes' stops (see networkDemandStops in ./demand-scope).
   */
  public setDemandScope(scope: DemandScope, networkStops: DemandCandidateStop[] = []): void {
    this.demandScope = scope;
    this.networkDemandStops = networkStops;
    this.recalculateDemandWalkability();
  }

  /**
   * Toggles the Student Demand Points layer visibility
   */
  public setDemandLayerVisibility(visible: boolean): void {
    this.isDemandLayerVisible = visible;
    this.demandLayer?.setVisible(visible);
  }

  /**
   * Switches the base map between light and (pure-black) dark; our layers and markers stay.
   */
  public setDarkMode(isDark: boolean): void {
    if (!this.mapInstance || this.isDestroyed) return;
    setMapTheme(this.mapInstance, isDark ? "dark" : "light");
  }

  /**
   * Sets Studio mode (ADD_STOP, INSPECT, VIEW)
   */
  public setStudioMode(mode: StudioMapMode): void {
    this.studioMode = mode;
    const isDraggable = mode === "EDIT_PINS";
    this.stopMarkersMap.forEach((marker) => marker.setDraggable(isDraggable));
    this.restZoneMarker?.setDraggable(isDraggable);
    this.updateMapCursor();
  }

  private updateMapCursor(): void {
    const target = this.mapInstance?.getCanvasContainer() ?? this.container;
    if (!target) return;
    if (this.studioMode === "ADD_STOP") {
      target.style.cursor = "crosshair";
    } else if (this.studioMode === "REORDER_CLICK") {
      target.style.cursor = "pointer";
    } else {
      target.style.cursor = "";
    }
  }

  /**
   * Computes the shortest perpendicular distance in meters from a coordinate
   * to the active snapped road line of the corridor.
   */
  private getDistanceToPathMeters(lat: number, lng: number): number {
    if (!this.cachedRoadPath || this.cachedRoadPath.length < 2) return Infinity;

    let minDistanceKm = Infinity;
    const len = this.cachedRoadPath.length;

    for (let i = 0; i < len - 1; i++) {
      const [lat1, lng1] = this.cachedRoadPath[i];
      const [lat2, lng2] = this.cachedRoadPath[i + 1];

      // Fast bounding-box prefilter (0.02 deg ~ 2.2 km)
      const minLat = Math.min(lat1, lat2) - 0.02;
      const maxLat = Math.max(lat1, lat2) + 0.02;
      const minLng = Math.min(lng1, lng2) - 0.02;
      const maxLng = Math.max(lng1, lng2) + 0.02;
      if (lat < minLat || lat > maxLat || lng < minLng || lng > maxLng) {
        continue;
      }

      const dx = lng2 - lng1;
      const dy = lat2 - lat1;
      const lenSq = dx * dx + dy * dy;

      let t = 0;
      if (lenSq > 0) {
        t = ((lng - lng1) * dx + (lat - lat1) * dy) / lenSq;
        t = Math.max(0, Math.min(1, t));
      }

      const projLat = lat1 + t * dy;
      const projLng = lng1 + t * dx;

      const d = calculateHaversineDistanceKm(lat, lng, projLat, projLng);
      if (d < minDistanceKm) {
        minDistanceKm = d;
      }
    }

    return minDistanceKm === Infinity ? Infinity : Math.round(minDistanceKm * 1000);
  }

  /**
   * Recalculates student walking distances to nearest stop and route corridor in real time.
   * A commuter is considered WALKABLE if:
   *  1) Direct distance to a designated station is <= 500m, OR
   *  2) The active transit corridor road runs directly past them (<= 500m).
   * Colors:
   * 🟢 <= 500m -> WALKABLE (Green)
   * 🟡 500m - 1000m -> MODERATE (Amber)
   * 🔴 > 1000m -> UNDERSERVED (Red)
   */
  private recalculateDemandWalkability(): void {
    if (!this.lib || !this.mapInstance) return;

    // Collect boardable candidate stops only (campus terminal + route stops; depots are non-revenue).
    const candidateStops: DemandCandidateStop[] = [];
    if (this.campusAnchor) {
      candidateStops.push({ name: `${this.campusAnchor.name} Terminal`, lat: this.campusAnchor.latitude, lng: this.campusAnchor.longitude });
    }
    this.studioStops.forEach((s) => {
      candidateStops.push({ name: s.name, lat: s.latitude, lng: s.longitude });
    });
    if (this.demandScope === "ALL") {
      candidateStops.push(...this.networkDemandStops);
    }

    let walkableCount = 0;
    let moderateCount = 0;
    let underservedCount = 0;

    this.demandPoints.forEach((student) => {
      let minStopDistanceKm = Infinity;
      let closestStopName = this.campusAnchor ? `${this.campusAnchor.name} Terminal` : "Campus Terminal";

      if (candidateStops.length > 0) {
        for (const st of candidateStops) {
          const dist = calculateHaversineDistanceKm(student.latitude, student.longitude, st.lat, st.lng);
          if (dist < minStopDistanceKm) {
            minStopDistanceKm = dist;
            closestStopName = st.routeName ? `${st.name} (${st.routeName})` : st.name;
          }
        }
      }

      const stopDistMeters = Number.isFinite(minStopDistanceKm) ? Math.round(minStopDistanceKm * 1000) : Infinity;
      const routeDistMeters = this.getDistanceToPathMeters(student.latitude, student.longitude);

      // Effective access distance is the closer of nearest stop or active road corridor proximity
      const effectiveDistMeters = Math.min(stopDistMeters, routeDistMeters);

      student.walkDistanceMeters = effectiveDistMeters;
      student.routeProximityMeters = routeDistMeters;
      student.stopDistanceMeters = stopDistMeters;
      student.nearestStopName = closestStopName;

      if (effectiveDistMeters <= 500) {
        student.walkStatus = "WALKABLE";
        walkableCount++;
      } else if (effectiveDistMeters <= 1000) {
        student.walkStatus = "MODERATE";
        moderateCount++;
      } else {
        student.walkStatus = "UNDERSERVED";
        underservedCount++;
      }
    });

    this.demandLayer?.setData({
      type: "FeatureCollection",
      features: this.demandPoints.map((s) => ({
        type: "Feature",
        properties: {
          id: s.id,
          color: DEMAND_COLORS[s.walkStatus],
          radius: 7,
          ring: s.walkStatus === "UNDERSERVED" ? 11 : 0,
          sort: s.walkStatus === "UNDERSERVED" ? 30 : 10,
        },
        geometry: { type: "Point", coordinates: [s.longitude, s.latitude] },
      })),
    });

    const total = this.demandPoints.length;
    const walkablePercent = total > 0 ? Math.round((walkableCount / total) * 100) : 0;

    if (this.config.onDemandMetricsCalculated) {
      this.config.onDemandMetricsCalculated({
        total,
        walkable: walkableCount,
        moderate: moderateCount,
        underserved: underservedCount,
        walkablePercent,
      });
    }
  }

  /** Student card (was the Google InfoWindow of the demand pin). Every data value is escaped. */
  private showDemandCard(student: StudentDemandPoint): void {
    const routeDistMeters = student.routeProximityMeters ?? Infinity;
    const stopDistMeters = student.stopDistanceMeters ?? Infinity;
    const isDirectlyOnRoute = routeDistMeters <= 500;
    const statusBadge =
      student.walkStatus === "WALKABLE"
        ? `<span style="background: #D1FAE5; color: #065F46; padding: 2px 7px; border-radius: 6px; font-weight: 800; font-size: 12px;">🟢 WALKABLE (&lt;500m)</span>`
        : student.walkStatus === "MODERATE"
        ? `<span style="background: #FEF3C7; color: #92400E; padding: 2px 7px; border-radius: 6px; font-weight: 800; font-size: 12px;">🟡 MODERATE (500m-1km)</span>`
        : `<span style="background: #FEE2E2; color: #991B1B; padding: 2px 7px; border-radius: 6px; font-weight: 800; font-size: 12px;">🔴 UNDERSERVED (&gt;1km)</span>`;

    const routeDistLabel = !Number.isFinite(routeDistMeters)
      ? "Not set"
      : routeDistMeters < 1000
        ? `~${routeDistMeters}m (Along Active Corridor)`
        : `${(routeDistMeters / 1000).toFixed(1)} km`;
    const stopDistLabel = !Number.isFinite(stopDistMeters)
      ? "Not set"
      : stopDistMeters < 1000
        ? `~${stopDistMeters}m`
        : `~${(stopDistMeters / 1000).toFixed(1)} km`;
    const metaLine = [student.department, student.semester].filter(Boolean).join(" • ") || "Details not set";
    const content = `
      <div style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 4px; min-width: 220px; color: #111827;">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; gap: 4px;">
          <span style="font-size: 12px; font-weight: 800; color: #6B7280; text-transform: uppercase;">Student Demand Pin</span>
          ${statusBadge}
        </div>
        <div style="font-size: 13px; font-weight: 900; color: #111827;">${escapeHtml(student.name)}</div>
        <div style="font-size: 12px; color: #6B7280; margin-top: 1px;">${escapeHtml(metaLine)}</div>
        <div style="margin-top: 8px; padding-top: 6px; border-top: 1px solid #E5E7EB; font-size: 12px; color: #374151; display: flex; flex-direction: column; gap: 3px;">
          <div>Corridor Proximity: <strong style="${isDirectlyOnRoute ? "color: #059669;" : ""}">${escapeHtml(routeDistLabel)}</strong></div>
          <div>Nearest Stop: <strong>${escapeHtml(student.nearestStopName || "Not set")}</strong> (${escapeHtml(stopDistLabel)})</div>
        </div>
        ${isDirectlyOnRoute && Number.isFinite(stopDistMeters) && stopDistMeters > 500 ? `
          <div style="margin-top: 6px; background: #ECFDF5; border: 1px solid #A7F3D0; border-radius: 8px; padding: 5px 8px; font-size: 12px; color: #065F46; line-height: 1.35;">
            <strong>Direct Corridor Access:</strong> Bus travels along this road! Click <strong>"Add stops"</strong> to place a boarding stop here.
          </div>
        ` : ""}
      </div>
    `;
    this.showInfoWindow([student.latitude, student.longitude], content);
  }

  /**
   * Recalculates road geometry along the road network (/api/geo/directions).
   * Revenue corridor (solid violet) and optional depot deadhead leg (dashed muted) are fetched and drawn separately.
   * AbortController + request ID prevent stale responses from overwriting newer routes.
   * Without a road answer the stops are joined by straight lines and no km / min are reported.
   */
  public async recalculateRoutePath(): Promise<void> {
    if (!this.lib || !this.mapInstance || this.isDestroyed) return;

    this.routeAbortController?.abort();
    const abortController = new AbortController();
    this.routeAbortController = abortController;
    const reqId = ++this.routeRequestId;

    const { revenuePoints, depotLegPoints } = buildStudioPathPoints(
      this.campusAnchor,
      this.studioStops,
      this.routeDirection,
      this.showDepotLeg ? this.restZoneAnchor : null,
      this.destinationCampusAnchor
    );

    if (revenuePoints.length < 2) {
      this.clearPolylines();
      this.config.onRouteMetricsCalculated?.({ distanceKm: null, durationMins: null });
      return;
    }

    // Fetch optional depot deadhead leg independently (never affects routeMetrics or walkability).
    if (this.showDepotLeg && depotLegPoints.length === 2) {
      void this.renderDepotDeadheadLeg(depotLegPoints, reqId, abortController.signal);
    } else {
      this.clearDepotLegPolyline();
    }

    const coordsParam = revenuePoints.map((p) => `${p.lat},${p.lng}`).join(";");
    const isStale = () => this.isDestroyed || reqId !== this.routeRequestId;

    try {
      const res = await fetch(`/api/geo/directions?mode=drive&coords=${encodeURIComponent(coordsParam)}`, {
        signal: abortController.signal,
      });
      if (isStale()) return;
      if (res.ok) {
        const data = await res.json();
        if (isStale()) return;
        if (data.success && Array.isArray(data.coordinates) && data.coordinates.length >= 2 && data.provider !== "fallback_waypoints") {
          this.renderOverviewPath(data.coordinates as LatLngTuple[]);
          if (this.config.onRouteMetricsCalculated) {
            const distanceKm = Number.isFinite(Number(data.distanceMeters)) && Number(data.distanceMeters) > 0
              ? parseFloat((Number(data.distanceMeters) / 1000).toFixed(1))
              : null;
            const durationMins = Number.isFinite(Number(data.durationSeconds)) && Number(data.durationSeconds) > 0
              ? Math.round(Number(data.durationSeconds) / 60) + (this.studioStops.length * 2)
              : null;
            this.config.onRouteMetricsCalculated({ distanceKm, durationMins });
          }
          return;
        }
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || isStale()) return;
      console.warn("[TransitStudioMapController] Server road geometry error:", err);
    }

    if (isStale()) return;

    // Fallback to direct line (no fake metrics reported)
    this.renderOverviewPath(revenuePoints.map((p) => [p.lat, p.lng] as LatLngTuple));
    this.config.onRouteMetricsCalculated?.({ distanceKm: null, durationMins: null });
  }

  private async renderDepotDeadheadLeg(points: { lat: number; lng: number }[], reqId: number, signal: AbortSignal): Promise<void> {
    const isStale = () => this.isDestroyed || reqId !== this.routeRequestId || !this.showDepotLeg;
    let path: LatLngTuple[] = points.map((p) => [p.lat, p.lng]);
    try {
      const coordsParam = points.map((p) => `${p.lat},${p.lng}`).join(";");
      const res = await fetch(`/api/geo/directions?mode=drive&coords=${encodeURIComponent(coordsParam)}`, { signal });
      if (isStale()) return;
      if (res.ok) {
        const data = await res.json();
        if (isStale()) return;
        if (data.success && Array.isArray(data.coordinates) && data.coordinates.length >= 2 && data.provider !== "fallback_waypoints") {
          path = data.coordinates as LatLngTuple[];
        }
      }
    } catch (err: any) {
      if (err?.name === "AbortError" || isStale()) return;
    }
    if (isStale() || !this.mapInstance) return;
    if (this.depotLegLine) this.depotLegLine.setPath(path);
    else this.depotLegLine = addLine(this.mapInstance, path, LINE_STYLES.depot);
  }

  private renderOverviewPath(path: LatLngTuple[]): void {
    if (!this.mapInstance) return;
    this.cachedRoadPath = path || [];
    // Revenue corridor: solid brand violet with a soft casing and direction arrows.
    if (this.roadLine) this.roadLine.setPath(this.cachedRoadPath);
    else
      this.roadLine = addLine(this.mapInstance, this.cachedRoadPath, {
        ...LINE_STYLES.route,
        casing: { color: BRAND.violetDark, width: 10, opacity: 0.25 },
        arrows: true,
      });

    // Re-evaluate demand walkability against the newly snapped road corridor
    this.recalculateDemandWalkability();
  }

  private clearRevenuePolylines(): void {
    this.cachedRoadPath = [];
    this.roadLine?.remove();
    this.roadLine = null;
  }

  private clearDepotLegPolyline(): void {
    this.depotLegLine?.remove();
    this.depotLegLine = null;
  }

  private clearPolylines(): void {
    this.clearRevenuePolylines();
    this.clearDepotLegPolyline();
  }

  private showInfoWindow(position: LatLngTuple, content: string): void {
    if (!this.popup || !this.mapInstance) return;
    openPopup(this.popup, this.mapInstance, position, content);
  }

  /**
   * Fits bounds across Campus, Rest Zone, and all intermediate stops
   */
  public fitRouteBounds(): void {
    if (!this.mapInstance) return;
    const pts: LatLngTuple[] = [];
    if (this.campusAnchor) pts.push([this.campusAnchor.latitude, this.campusAnchor.longitude]);
    if (this.destinationCampusAnchor) pts.push([this.destinationCampusAnchor.latitude, this.destinationCampusAnchor.longitude]);
    if (this.showDepotLeg && this.restZoneAnchor) pts.push([this.restZoneAnchor.latitude, this.restZoneAnchor.longitude]);
    this.studioStops.forEach((s) => pts.push([s.latitude, s.longitude]));
    // One point: Google's fitBounds zoomed right in; keep a street-level view instead.
    if (pts.length) fitToPoints(this.mapInstance, pts, { maxZoom: pts.length === 1 ? 15 : 18, padding: 60 });
  }

  /**
   * Disposes of all map resources, markers, listeners, and lines
   */
  public override destroy(): void {
    this.routeAbortController?.abort();
    this.routeAbortController = null;
    this.popup?.remove();
    this.popup = null;
    this.stopMarkersMap.clear();
    this.catalogMarkersMap.clear();
    this.campusMarker = this.destinationCampusMarker = this.restZoneMarker = null;
    this.roadLine = this.depotLegLine = null;
    this.demandLayer = null;
    super.destroy();
  }
}

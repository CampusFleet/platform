/**
 * Onboarding home-pin map (MapLibre GL JS + OpenFreeMap tiles, see ./maplibre.ts).
 * - Draggable home pin; tap the map to move it (tap is the non-drag alternative, WCAG 2.5.7).
 * - Assigned route drawn along the roads (/api/geo/directions), other stops as dots.
 * - Boarding stop marker and a dotted walking path home → stop with distance and time.
 * Public methods are unchanged, so OnboardingPinMap.tsx is untouched.
 */
import { BaseMapController, MapCoordinates } from "./BaseMapController";
import type { Stop, Route } from "@/lib/types";
import { createHomePinMarkerSvgUri, createPickupStopMarkerSvgUri } from "@/components/maps/google/markerIcons";
import {
  BRAND,
  LINE_STYLES,
  addLine,
  createPin,
  fitToPoints,
  isMapLoadCancelled,
  loadMap,
  onMapClick,
  pillElement,
  routeDotElement,
  showMapError,
  type LineHandle,
  type MapLib,
  type PinMarker,
} from "./maplibre";
import { fetchRoad, midpoint, routeStopsOrdered, straightMeters, validCoords, type LatLngTuple } from "./road-path";

export interface OnboardingPinControllerConfig {
  zoom?: number;
  onLocationChange: (coords: MapCoordinates) => void;
}

export class OnboardingPinController extends BaseMapController {
  private lib: MapLib | null = null;
  private homeMarker: PinMarker | null = null;
  private stopMarker: PinMarker | null = null;
  private walkLine: LineHandle | null = null;
  private walkLabel: PinMarker | null = null;
  private walkLabelText = "";
  private corridor: LineHandle | null = null;
  private routeDots: PinMarker[] = [];
  private home: MapCoordinates = { latitude: 29.220936, longitude: 79.514496 };
  private pickupStop: Stop | null = null;
  private catalog: Stop[] = [];
  private fitted = false;
  private walkAbort: AbortController | null = null;
  private routeAbort: AbortController | null = null;

  constructor(private config: OnboardingPinControllerConfig) {
    super({ zoom: config.zoom ?? 15 });
  }

  public async initialize(container: HTMLElement, initialCoords: MapCoordinates): Promise<void> {
    this.container = container;
    this.home = initialCoords;
    try {
      const { lib, map } = await loadMap(container, { center: initialCoords, zoom: this.options.zoom ?? 15, isCancelled: () => this.isDestroyed });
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
    onMapClick(map, (latitude, longitude) => {
      const c = { latitude, longitude };
      this.setHomePin(c, true);
      this.config.onLocationChange(c);
    });
    this.homeMarker = createPin(lib, map, {
      position: initialCoords,
      draggable: true,
      iconUrl: createHomePinMarkerSvgUri(),
      width: 44,
      anchor: [22, 44],
      title: "Your home (drag or tap the map)",
      zIndex: 1500,
      onDragEnd: (c) => {
        this.home = c;
        this.panTo(c);
        this.config.onLocationChange(c);
        this.updateWalk();
      },
    });
  }

  public setHomePin(coords: MapCoordinates, shouldPan = false): void {
    if (this.isDestroyed || !validCoords(coords)) return;
    this.home = coords;
    this.homeMarker?.setPosition(coords);
    if (shouldPan) this.panTo(coords);
    this.updateWalk();
  }

  public setPickupStop(stop?: Stop | null, distMeters?: number, walkMins?: number): void {
    const lib = this.lib;
    const map = this.mapInstance;
    if (this.isDestroyed || !lib || !map) return;
    this.pickupStop = stop || null;
    this.stopMarker?.remove();
    this.stopMarker = null;
    if (!stop || !validCoords(stop)) {
      this.clearWalk();
      return;
    }
    this.stopMarker = createPin(lib, map, {
      position: stop,
      iconUrl: createPickupStopMarkerSvgUri(),
      width: 40,
      anchor: [20, 40],
      title: `Boarding: ${stop.name}`,
      zIndex: 1200,
    });
    this.updateWalk(distMeters, walkMins);
    if (!this.fitted) {
      this.fitWalkingBounds();
      this.fitted = true;
    }
  }

  public setAssignedRoute(route?: Route | null, allStops?: Stop[]): void {
    const lib = this.lib;
    const map = this.mapInstance;
    if (this.isDestroyed || !lib || !map) return;
    if (allStops) this.catalog = allStops;
    this.corridor?.remove();
    this.corridor = null;
    this.routeDots.forEach((m) => m.remove());
    this.routeDots = [];
    if (!route) return;
    const stops = routeStopsOrdered(route as any, this.catalog);
    if (stops.length < 2) return;
    const pts: LatLngTuple[] = stops.map((s) => [s.latitude, s.longitude]);
    const color = (route as any).color || BRAND.violet;
    this.corridor = addLine(map, pts, { ...LINE_STYLES.route, color });
    for (const s of stops) {
      if (s.id === this.pickupStop?.id) continue;
      this.routeDots.push(createPin(lib, map, { position: s, element: routeDotElement(color), title: s.name, zIndex: 600 }));
    }
    this.routeAbort?.abort();
    const ac = new AbortController();
    this.routeAbort = ac;
    fetchRoad("drive", pts, ac.signal)
      .then((r) => {
        if (r && !ac.signal.aborted && !this.isDestroyed) this.corridor?.setPath(r.points);
      })
      .catch(() => undefined);
  }

  public recenterOnHome(): void {
    this.setView(this.home, 16);
  }

  public fitWalkingBounds(): void {
    const map = this.mapInstance;
    if (!map || this.isDestroyed) return;
    const pts: LatLngTuple[] = [[this.home.latitude, this.home.longitude]];
    if (this.pickupStop && validCoords(this.pickupStop)) pts.push([this.pickupStop.latitude, this.pickupStop.longitude]);
    fitToPoints(map, pts, { maxZoom: 16, padding: 45 });
  }

  public async locateCurrentDevice(): Promise<MapCoordinates> {
    return new Promise((resolve, reject) => {
      if (typeof window === "undefined" || !navigator.geolocation) {
        reject(new Error("Geolocation not supported"));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const c = { latitude: Number(pos.coords.latitude.toFixed(6)), longitude: Number(pos.coords.longitude.toFixed(6)) };
          this.setHomePin(c, true);
          this.config.onLocationChange(c);
          resolve(c);
        },
        reject,
        { enableHighAccuracy: true, timeout: 8000 }
      );
    });
  }

  private updateWalk(distMeters?: number, walkMins?: number): void {
    const stop = this.pickupStop;
    if (!this.lib || !this.mapInstance || !stop || !validCoords(stop)) {
      this.clearWalk();
      return;
    }
    const home: LatLngTuple = [this.home.latitude, this.home.longitude];
    const dest: LatLngTuple = [stop.latitude, stop.longitude];
    const dist = distMeters || straightMeters(this.home, stop);
    const mins = walkMins || Math.max(1, Math.round(dist / 80));
    this.drawWalk([home, dest], dist, mins);
    this.walkAbort?.abort();
    const ac = new AbortController();
    this.walkAbort = ac;
    fetchRoad("walk", [home, dest], ac.signal)
      .then((r) => {
        if (!r || ac.signal.aborted || this.isDestroyed) return;
        const d = r.distanceMeters || dist;
        this.drawWalk(r.points, d, Math.max(1, Math.round((r.durationSeconds || mins * 60) / 60)));
      })
      .catch(() => undefined);
  }

  private drawWalk(path: LatLngTuple[], meters: number, mins: number) {
    const lib = this.lib!;
    const map = this.mapInstance!;
    if (!this.walkLine) this.walkLine = addLine(map, path, LINE_STYLES.walk);
    else this.walkLine.setPath(path);
    const at = midpoint(path);
    const text = `🚶 ${meters} m · ~${mins} min walk`;
    if (!this.walkLabel || text !== this.walkLabelText) {
      this.walkLabel?.remove();
      this.walkLabel = createPin(lib, map, { position: at, element: pillElement(text, "#047857"), passive: true, zIndex: 900 });
      this.walkLabelText = text;
    } else this.walkLabel.setPosition(at);
  }

  private clearWalk() {
    this.walkLine?.remove();
    this.walkLabel?.remove();
    this.walkLine = null;
    this.walkLabel = null;
    this.walkLabelText = "";
  }

  public override destroy(): void {
    this.walkAbort?.abort();
    this.routeAbort?.abort();
    this.routeDots = [];
    this.corridor = null;
    this.walkLine = null;
    this.walkLabel = null;
    this.homeMarker = null;
    this.stopMarker = null;
    super.destroy();
  }
}

/**
 * Onboarding home-pin map (Google Maps JavaScript API).
 * - Draggable home pin; tap the map to move it.
 * - Assigned route drawn along the roads (Directions via /api/geo/directions), other stops as dots.
 * - Boarding stop marker and a dashed walking path home → stop with distance and time.
 * Public methods are unchanged from the Leaflet version, so OnboardingPinMap.tsx is untouched.
 */
import { BaseMapController, MapCoordinates } from "./BaseMapController";
import type { Stop, Route } from "@/lib/types";
import { createHomePinMarkerSvgUri, createPickupStopMarkerSvgUri } from "@/components/maps/google/markerIcons";
import {
  createCorridor,
  createMap,
  createWalkLine,
  fetchRoad,
  fitPoints,
  ll,
  loadGoogleMaps,
  midpoint,
  pillIcon,
  routeDotIcon,
  routeStopsOrdered,
  showMapError,
  straightMeters,
  svgIcon,
  validCoords,
  type Corridor,
  type LatLngTuple,
} from "./google-layers";

export interface OnboardingPinControllerConfig {
  zoom?: number;
  onLocationChange: (coords: MapCoordinates) => void;
}

export class OnboardingPinController extends BaseMapController {
  private g: typeof google | null = null;
  private homeMarker: google.maps.Marker | null = null;
  private stopMarker: google.maps.Marker | null = null;
  private walkLine: google.maps.Polyline | null = null;
  private walkLabel: google.maps.Marker | null = null;
  private corridor: Corridor | null = null;
  private routeDots: google.maps.Marker[] = [];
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
    let g: typeof google;
    try {
      g = await loadGoogleMaps();
    } catch (e) {
      showMapError(container, (e as Error).message);
      throw e;
    }
    if (this.isDestroyed || !this.container) return;
    this.g = g;
    const map = createMap(g, container, initialCoords, this.options.zoom ?? 15);
    this.mapInstance = map;
    map.addListener("click", (e: google.maps.MapMouseEvent) => {
      if (!e.latLng) return;
      const c = { latitude: Number(e.latLng.lat().toFixed(6)), longitude: Number(e.latLng.lng().toFixed(6)) };
      this.setHomePin(c, true);
      this.config.onLocationChange(c);
    });
    this.homeMarker = new g.maps.Marker({
      map,
      position: ll(initialCoords),
      draggable: true,
      icon: svgIcon(g, createHomePinMarkerSvgUri(), 44, true),
      title: "Your home (drag or tap the map)",
      zIndex: 1500,
    });
    this.homeMarker.addListener("dragend", () => {
      const p = this.homeMarker?.getPosition();
      if (!p) return;
      const c = { latitude: Number(p.lat().toFixed(6)), longitude: Number(p.lng().toFixed(6)) };
      this.home = c;
      map.panTo(ll(c));
      this.config.onLocationChange(c);
      this.updateWalk();
    });
  }

  public setHomePin(coords: MapCoordinates, shouldPan = false): void {
    if (this.isDestroyed || !validCoords(coords)) return;
    this.home = coords;
    this.homeMarker?.setPosition(ll(coords));
    if (shouldPan) this.mapInstance?.panTo(ll(coords));
    this.updateWalk();
  }

  public invalidateSize(): void {
    // Google Maps resizes with its container automatically.
  }

  public setPickupStop(stop?: Stop | null, distMeters?: number, walkMins?: number): void {
    const g = this.g;
    if (this.isDestroyed || !g || !this.mapInstance) return;
    this.pickupStop = stop || null;
    this.stopMarker?.setMap(null);
    this.stopMarker = null;
    if (!stop || !validCoords(stop)) {
      this.clearWalk();
      return;
    }
    this.stopMarker = new g.maps.Marker({
      map: this.mapInstance,
      position: ll(stop),
      icon: svgIcon(g, createPickupStopMarkerSvgUri(), 40, true),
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
    const g = this.g;
    if (this.isDestroyed || !g || !this.mapInstance) return;
    if (allStops) this.catalog = allStops;
    this.corridor?.remove();
    this.corridor = null;
    this.routeDots.forEach((m) => m.setMap(null));
    this.routeDots = [];
    if (!route) return;
    const stops = routeStopsOrdered(route as any, this.catalog);
    if (stops.length < 2) return;
    const pts: LatLngTuple[] = stops.map((s) => [s.latitude, s.longitude]);
    const color = (route as any).color || "#2563EB";
    this.corridor = createCorridor(g, this.mapInstance, pts, color);
    for (const s of stops) {
      if (s.id === this.pickupStop?.id) continue;
      this.routeDots.push(new g.maps.Marker({ map: this.mapInstance, position: ll(s), icon: routeDotIcon(g, color), title: s.name, zIndex: 600 }));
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
    const g = this.g;
    if (!g || !this.mapInstance || this.isDestroyed) return;
    const pts: LatLngTuple[] = [[this.home.latitude, this.home.longitude]];
    if (this.pickupStop && validCoords(this.pickupStop)) pts.push([this.pickupStop.latitude, this.pickupStop.longitude]);
    fitPoints(g, this.mapInstance, pts, 16, 45);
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
    const g = this.g;
    const stop = this.pickupStop;
    if (!g || !this.mapInstance || !stop || !validCoords(stop)) {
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
    const g = this.g!;
    if (!this.walkLine) this.walkLine = createWalkLine(g, this.mapInstance, path);
    else this.walkLine.setPath(path.map(([lat, lng]) => ({ lat, lng })));
    const [lat, lng] = midpoint(path);
    const icon = pillIcon(g, `🚶 ${meters} m · ~${mins} min walk`, "#047857");
    if (!this.walkLabel) this.walkLabel = new g.maps.Marker({ map: this.mapInstance, position: { lat, lng }, icon, clickable: false, zIndex: 900 });
    else {
      this.walkLabel.setPosition({ lat, lng });
      this.walkLabel.setIcon(icon);
    }
  }

  private clearWalk() {
    this.walkLine?.setMap(null);
    this.walkLabel?.setMap(null);
    this.walkLine = null;
    this.walkLabel = null;
  }

  public override destroy(): void {
    this.walkAbort?.abort();
    this.routeAbort?.abort();
    this.clearWalk();
    this.corridor?.remove();
    this.routeDots.forEach((m) => m.setMap(null));
    this.homeMarker?.setMap(null);
    this.stopMarker?.setMap(null);
    this.routeDots = [];
    this.corridor = null;
    this.homeMarker = null;
    this.stopMarker = null;
    super.destroy();
  }
}

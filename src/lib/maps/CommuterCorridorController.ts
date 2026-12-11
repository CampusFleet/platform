/**
 * Commuter / crew live corridor map (Google Maps JavaScript API).
 * Home pin, boarding stop + walking path, the route along the roads, the live bus and the phone's
 * own position with heading. Public methods are unchanged from the Leaflet version, so
 * CommuterCorridorMap.tsx (student radar, crew live map) is untouched.
 */
import { BaseMapController, MapCoordinates } from "./BaseMapController";
import type { Stop, Route } from "@/lib/types";
import { DARK_MAP_STYLES } from "@/components/maps/google/mapStyles";
import { BUS_MARKER_ANCHOR_Y, BUS_MARKER_RATIO, createBusMarkerSvgUri, createHomePinMarkerSvgUri, createPickupStopMarkerSvgUri } from "@/components/maps/google/markerIcons";
import { gpsFreshness } from "@/lib/telematics/freshness";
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

type Theme = "GOOGLE_STREETS" | "GOOGLE_HYBRID" | "CARTO_DARK";

export interface CommuterCorridorControllerConfig {
  zoom?: number;
  tileTheme?: Theme;
  onStopClick?: (stop: Stop) => void;
  onBusClick?: () => void;
}

export class CommuterCorridorController extends BaseMapController {
  private g: typeof google | null = null;
  private theme: Theme = "GOOGLE_STREETS";
  private homeMarker: google.maps.Marker | null = null;
  private stopMarker: google.maps.Marker | null = null;
  private walkLine: google.maps.Polyline | null = null;
  private walkLabel: google.maps.Marker | null = null;
  private corridor: Corridor | null = null;
  private routeDots: google.maps.Marker[] = [];
  private busMarker: google.maps.Marker | null = null;
  private busInfo: google.maps.InfoWindow | null = null;
  private gpsMarker: google.maps.Marker | null = null;
  private gpsHalo: google.maps.Marker | null = null;

  private homeCoords: MapCoordinates | null = null;
  private pickupStop: Stop | null = null;
  private catalog: Stop[] = [];
  private busLocation: any = null;
  private gpsCoords: MapCoordinates | null = null;
  private heading = 0;
  private fitted = false;
  private walkAbort: AbortController | null = null;
  private routeAbort: AbortController | null = null;

  constructor(private config: CommuterCorridorControllerConfig = {}) {
    super({ zoom: config.zoom ?? 15 });
  }

  public async initialize(container: HTMLElement, initialCoords: MapCoordinates): Promise<void> {
    this.container = container;
    this.homeCoords = initialCoords;
    let g: typeof google;
    try {
      g = await loadGoogleMaps();
    } catch (e) {
      showMapError(container, (e as Error).message);
      throw e;
    }
    if (this.isDestroyed || !this.container) return;
    this.g = g;
    this.mapInstance = createMap(g, container, initialCoords, this.options.zoom ?? 15);
    this.setTileTheme(this.config.tileTheme || "GOOGLE_STREETS", true);
    this.drawHome();
  }

  public invalidateSize(): void {
    // Google Maps resizes with its container automatically.
  }

  public setHomeLocation(coords: MapCoordinates | null): void {
    if (this.isDestroyed || !validCoords(coords)) return;
    this.homeCoords = coords;
    this.drawHome();
    this.updateWalk();
  }

  public setPickupStop(stop: Stop | null, distMeters?: number, walkMins?: number): void {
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
    this.stopMarker.addListener("click", () => this.config.onStopClick?.(stop));
    this.updateWalk(distMeters, walkMins);
    if (!this.fitted) {
      this.fitWalkingBounds();
      this.fitted = true;
    }
  }

  public setAssignedRoute(route: Route | null, allStops: Stop[] = []): void {
    const g = this.g;
    if (this.isDestroyed || !g || !this.mapInstance) return;
    this.catalog = allStops;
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
      const m = new g.maps.Marker({ map: this.mapInstance, position: ll(s), icon: routeDotIcon(g, color), title: s.name, zIndex: 600 });
      const full = this.catalog.find((x) => x.id === s.id);
      if (full) m.addListener("click", () => this.config.onStopClick?.(full));
      this.routeDots.push(m);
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

  public setLiveBusLocation(busLoc: any, busName = "Campus Shuttle"): void {
    const g = this.g;
    if (this.isDestroyed || !g || !this.mapInstance) return;
    this.busLocation = busLoc;
    if (!busLoc || !validCoords(busLoc)) {
      this.busMarker?.setMap(null);
      this.busMarker = null;
      return;
    }
    const pos = ll(busLoc);
    const speed = Math.round(busLoc.speedKmh ?? busLoc.speed ?? 0);
    const heading = Math.round(busLoc.headingDeg ?? busLoc.heading ?? 0);
    const label = busName.replace(/^Bus\s*/i, "") || busName;
    // Age known (manager / crew maps): colour by freshness; otherwise the bus is shown as live.
    const status = busLoc.ageSeconds != null ? gpsFreshness(Number(busLoc.ageSeconds)) : "live";
    const iconH = Math.round(46 * BUS_MARKER_RATIO);
    const icon: google.maps.Icon = {
      url: createBusMarkerSvgUri(label, heading, status),
      scaledSize: new g.maps.Size(46, iconH),
      anchor: new g.maps.Point(23, Math.round(iconH * BUS_MARKER_ANCHOR_Y)),
    };
    const html = `<div style="font:12px -apple-system,Segoe UI,Roboto,sans-serif;min-width:180px"><b style="font-size:13px">${busName.replace(/[<>&]/g, "")}</b><div style="color:#475569;margin-top:2px">${speed > 2 ? `Moving · ${speed} km/h` : "Stopped"}</div><a href="https://www.google.com/maps/search/?api=1&query=${pos.lat},${pos.lng}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:6px;color:#0284c7;font-weight:700;font-size:11px">Open in Google Maps ↗</a></div>`;
    if (!this.busMarker) {
      this.busMarker = new g.maps.Marker({ map: this.mapInstance, position: pos, icon, title: busName, zIndex: 1600 });
      this.busInfo = new g.maps.InfoWindow({ content: html });
      this.busMarker.addListener("click", () => {
        this.busInfo?.open({ map: this.mapInstance, anchor: this.busMarker! });
        this.config.onBusClick?.();
      });
    } else {
      this.busMarker.setPosition(pos);
      this.busMarker.setIcon(icon);
      this.busInfo?.setContent(html);
    }
  }

  public setDeviceGps(coords: MapCoordinates | null, headingDeg?: number | null): void {
    const g = this.g;
    if (this.isDestroyed || !g || !this.mapInstance) return;
    if (headingDeg != null && Number.isFinite(headingDeg)) this.heading = ((headingDeg % 360) + 360) % 360;
    this.gpsCoords = coords;
    if (!coords || !validCoords(coords)) {
      this.gpsMarker?.setMap(null);
      this.gpsHalo?.setMap(null);
      this.gpsMarker = null;
      this.gpsHalo = null;
      return;
    }
    const pos = ll(coords);
    const arrow: google.maps.Symbol = {
      path: g.maps.SymbolPath.FORWARD_CLOSED_ARROW,
      scale: 5,
      rotation: this.heading,
      fillColor: "#2563EB",
      fillOpacity: 1,
      strokeColor: "#FFFFFF",
      strokeWeight: 2,
    };
    const halo: google.maps.Symbol = { path: g.maps.SymbolPath.CIRCLE, scale: 14, fillColor: "#3B82F6", fillOpacity: 0.18, strokeColor: "#3B82F6", strokeOpacity: 0.35, strokeWeight: 1 };
    if (!this.gpsMarker) {
      this.gpsHalo = new g.maps.Marker({ map: this.mapInstance, position: pos, icon: halo, clickable: false, zIndex: 1540 });
      this.gpsMarker = new g.maps.Marker({ map: this.mapInstance, position: pos, icon: arrow, title: "You are here", zIndex: 1550 });
      this.gpsMarker.addListener("click", () => this.recenterOnGps());
    } else {
      this.gpsMarker.setPosition(pos);
      this.gpsMarker.setIcon(arrow);
      this.gpsHalo?.setPosition(pos);
    }
  }

  public recenterOnGps(): void {
    const t = this.gpsCoords || this.homeCoords;
    if (t && validCoords(t)) this.setView(t, 17);
  }

  public fitWalkingBounds(): void {
    const g = this.g;
    if (!g || !this.mapInstance || this.isDestroyed) return;
    const pts: LatLngTuple[] = [];
    if (validCoords(this.homeCoords)) pts.push([this.homeCoords!.latitude, this.homeCoords!.longitude]);
    if (this.pickupStop && validCoords(this.pickupStop)) pts.push([this.pickupStop.latitude, this.pickupStop.longitude]);
    fitPoints(g, this.mapInstance, pts, 16, 50);
  }

  public recenterOnHome(): void {
    if (validCoords(this.homeCoords)) this.setView(this.homeCoords!, 16);
  }

  public recenterOnBus(): void {
    if (validCoords(this.busLocation)) this.setView({ latitude: Number(this.busLocation.latitude), longitude: Number(this.busLocation.longitude) }, 16);
  }

  public recenterOnStop(stop?: Stop | null): void {
    const t = stop || this.pickupStop;
    if (t && validCoords(t)) this.setView(t, 16);
  }

  public recenterOnCoords(coords: { latitude: number; longitude: number } | null, zoom = 16): void {
    if (coords && validCoords(coords)) this.setView(coords, zoom);
  }

  /** GOOGLE_STREETS = road map, GOOGLE_HYBRID = satellite with labels, CARTO_DARK = dark road map. */
  public setTileTheme(theme: Theme, force = false): void {
    if (!this.mapInstance || this.isDestroyed) return;
    if (!force && this.theme === theme) return;
    this.theme = theme;
    if (theme === "GOOGLE_HYBRID") this.mapInstance.setOptions({ mapTypeId: "hybrid", styles: [] });
    else if (theme === "CARTO_DARK") this.mapInstance.setOptions({ mapTypeId: "roadmap", styles: DARK_MAP_STYLES });
    else this.mapInstance.setOptions({ mapTypeId: "roadmap", styles: [] });
  }

  public fitCorridorBounds(): void {
    const g = this.g;
    if (!g || !this.mapInstance || this.isDestroyed) return;
    const pts: LatLngTuple[] = [...(this.corridor?.getPath() || [])];
    if (validCoords(this.homeCoords)) pts.push([this.homeCoords!.latitude, this.homeCoords!.longitude]);
    if (validCoords(this.busLocation)) pts.push([Number(this.busLocation.latitude), Number(this.busLocation.longitude)]);
    if (pts.length >= 2) fitPoints(g, this.mapInstance, pts, 15, 45);
    else this.fitWalkingBounds();
  }

  private drawHome() {
    const g = this.g;
    if (!g || !this.mapInstance || !validCoords(this.homeCoords)) return;
    if (!this.homeMarker) {
      this.homeMarker = new g.maps.Marker({
        map: this.mapInstance,
        position: ll(this.homeCoords!),
        icon: svgIcon(g, createHomePinMarkerSvgUri(), 44, true),
        title: "Your home",
        zIndex: 1500,
      });
    } else this.homeMarker.setPosition(ll(this.homeCoords!));
  }

  private updateWalk(distMeters?: number, walkMins?: number) {
    const g = this.g;
    const stop = this.pickupStop;
    if (!g || !this.mapInstance || !validCoords(this.homeCoords) || !stop || !validCoords(stop)) {
      this.clearWalk();
      return;
    }
    const home: LatLngTuple = [this.homeCoords!.latitude, this.homeCoords!.longitude];
    const dest: LatLngTuple = [stop.latitude, stop.longitude];
    const dist = distMeters || straightMeters(this.homeCoords!, stop);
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
    [this.homeMarker, this.stopMarker, this.busMarker, this.gpsMarker, this.gpsHalo].forEach((m) => m?.setMap(null));
    this.busInfo?.close();
    this.routeDots = [];
    this.corridor = null;
    this.homeMarker = this.stopMarker = this.busMarker = this.gpsMarker = this.gpsHalo = null;
    super.destroy();
  }
}

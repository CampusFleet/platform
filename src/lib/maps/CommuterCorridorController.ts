/**
 * Commuter / crew live corridor map (MapLibre GL JS + OpenFreeMap tiles, see ./maplibre.ts).
 * Home pin, boarding stop + walking path, the route along the roads, the live bus and the phone's
 * own position with heading. Public methods are unchanged, so CommuterCorridorMap.tsx (student radar,
 * crew live map) is untouched.
 */
import { BaseMapController, MapCoordinates } from "./BaseMapController";
import type { Stop, Route } from "@/lib/types";
import { BUS_MARKER_ANCHOR_Y, BUS_MARKER_RATIO, createBusMarkerSvgUri, createHomePinMarkerSvgUri, createPickupStopMarkerSvgUri } from "@/components/maps/google/markerIcons";
import { gpsFreshness } from "@/lib/telematics/freshness";
import {
  BRAND,
  LINE_STYLES,
  addLine,
  createInfoPopup,
  createPin,
  escapeHtml,
  fitToPoints,
  isMapLoadCancelled,
  loadMap,
  openPopup,
  pillElement,
  routeDotElement,
  setMapTheme,
  showMapError,
  type LineHandle,
  type MapLib,
  type MapTheme,
  type PinMarker,
} from "./maplibre";
import { fetchRoad, midpoint, routeStopsOrdered, straightMeters, validCoords, type LatLngTuple } from "./road-path";
import type { Popup } from "maplibre-gl";

/** Old names kept for callers: GOOGLE_STREETS follows the app theme, CARTO_DARK is dark, GOOGLE_HYBRID is the street map. */
type Theme = "GOOGLE_STREETS" | "GOOGLE_HYBRID" | "CARTO_DARK";

export interface CommuterCorridorControllerConfig {
  zoom?: number;
  tileTheme?: Theme;
  onStopClick?: (stop: Stop) => void;
  onBusClick?: () => void;
}

/** Phone position: heading arrow inside a soft halo (one element). */
function gpsElement(heading: number): { el: HTMLElement; setHeading: (h: number) => void } {
  const el = document.createElement("div");
  el.style.cssText = "width:28px;height:28px;border-radius:50%;background:rgba(2,132,199,.18);border:1px solid rgba(2,132,199,.35);display:flex;align-items:center;justify-content:center";
  el.innerHTML = `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 1.5l6 14-6-3.6-6 3.6z" fill="#0284c7" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  const svg = el.firstElementChild as SVGElement;
  const setHeading = (h: number) => (svg.style.transform = `rotate(${h}deg)`);
  setHeading(heading);
  return { el, setHeading };
}

export class CommuterCorridorController extends BaseMapController {
  private lib: MapLib | null = null;
  private theme: Theme = "GOOGLE_STREETS";
  private homeMarker: PinMarker | null = null;
  private stopMarker: PinMarker | null = null;
  private walkLine: LineHandle | null = null;
  private walkLabel: PinMarker | null = null;
  private walkLabelText = "";
  private corridor: LineHandle | null = null;
  private routeDots: PinMarker[] = [];
  private busMarker: PinMarker | null = null;
  private busPopup: Popup | null = null;
  private busHtml = "";
  private gpsMarker: PinMarker | null = null;
  private gpsArrow: ((h: number) => void) | null = null;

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
    this.theme = this.config.tileTheme || "GOOGLE_STREETS";
    try {
      const { lib, map } = await loadMap(container, {
        center: initialCoords,
        zoom: this.options.zoom ?? 15,
        theme: this.mapTheme(this.theme),
        isCancelled: () => this.isDestroyed,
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
    this.drawHome();
  }

  private mapTheme(t: Theme): MapTheme {
    return t === "CARTO_DARK" ? "dark" : "auto";
  }

  public setHomeLocation(coords: MapCoordinates | null): void {
    if (this.isDestroyed || !validCoords(coords)) return;
    this.homeCoords = coords;
    this.drawHome();
    this.updateWalk();
  }

  public setPickupStop(stop: Stop | null, distMeters?: number, walkMins?: number): void {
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
      onClick: () => this.config.onStopClick?.(stop),
    });
    this.updateWalk(distMeters, walkMins);
    if (!this.fitted) {
      this.fitWalkingBounds();
      this.fitted = true;
    }
  }

  public setAssignedRoute(route: Route | null, allStops: Stop[] = []): void {
    const lib = this.lib;
    const map = this.mapInstance;
    if (this.isDestroyed || !lib || !map) return;
    this.catalog = allStops;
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
      const full = this.catalog.find((x) => x.id === s.id);
      this.routeDots.push(
        createPin(lib, map, { position: s, element: routeDotElement(color), title: s.name, zIndex: 600, onClick: full ? () => this.config.onStopClick?.(full) : undefined })
      );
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
    const lib = this.lib;
    const map = this.mapInstance;
    if (this.isDestroyed || !lib || !map) return;
    this.busLocation = busLoc;
    if (!busLoc || !validCoords(busLoc)) {
      this.busMarker?.remove();
      this.busMarker = null;
      this.busPopup?.remove();
      return;
    }
    const lat = Number(busLoc.latitude);
    const lng = Number(busLoc.longitude);
    const speed = Math.round(busLoc.speedKmh ?? busLoc.speed ?? 0);
    const heading = Math.round(busLoc.headingDeg ?? busLoc.heading ?? 0);
    const label = busName.replace(/^Bus\s*/i, "") || busName;
    // Age known (manager / crew maps): colour by freshness; otherwise the bus is shown as live.
    const status = busLoc.ageSeconds != null ? gpsFreshness(Number(busLoc.ageSeconds)) : "live";
    const w = 46;
    const h = Math.round(w * BUS_MARKER_RATIO);
    const anchor: [number, number] = [w / 2, Math.round(h * BUS_MARKER_ANCHOR_Y)];
    const icon = createBusMarkerSvgUri(label, heading, status);
    this.busHtml = `<div style="font:12px Inter,-apple-system,Segoe UI,Roboto,sans-serif;min-width:180px;color:#111827"><b style="font-size:13px">${escapeHtml(busName)}</b><div style="color:#475569;margin-top:2px">${speed > 2 ? `Moving · ${speed} km/h` : "Stopped"}</div><a href="https://www.google.com/maps/search/?api=1&amp;query=${lat},${lng}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:6px;color:#6d28d9;font-weight:700;font-size:12px">Open in Google Maps ↗</a></div>`;
    if (!this.busMarker) {
      this.busPopup = createInfoPopup(lib, map);
      this.busMarker = createPin(lib, map, {
        position: [lat, lng],
        iconUrl: icon,
        width: w,
        height: h,
        anchor,
        title: busName,
        zIndex: 1600,
        onClick: () => {
          if (this.busPopup && this.busMarker) openPopup(this.busPopup, map, this.busMarker.getPosition(), this.busHtml);
          this.config.onBusClick?.();
        },
      });
    } else {
      // Same marker, new position and icon: the map is never re-created for a live update.
      this.busMarker.setPosition([lat, lng]);
      this.busMarker.setIcon(icon, w, h, anchor);
      if (this.busPopup?.isOpen()) this.busPopup.setLngLat([lng, lat]).setHTML(this.busHtml);
    }
  }

  public setDeviceGps(coords: MapCoordinates | null, headingDeg?: number | null): void {
    const lib = this.lib;
    const map = this.mapInstance;
    if (this.isDestroyed || !lib || !map) return;
    if (headingDeg != null && Number.isFinite(headingDeg)) this.heading = ((headingDeg % 360) + 360) % 360;
    this.gpsCoords = coords;
    if (!coords || !validCoords(coords)) {
      this.gpsMarker?.remove();
      this.gpsMarker = null;
      this.gpsArrow = null;
      return;
    }
    if (!this.gpsMarker) {
      const { el, setHeading } = gpsElement(this.heading);
      this.gpsArrow = setHeading;
      this.gpsMarker = createPin(lib, map, { position: coords, element: el, title: "You are here", zIndex: 1550, onClick: () => this.recenterOnGps() });
    } else {
      this.gpsMarker.setPosition(coords);
      this.gpsArrow?.(this.heading);
    }
  }

  public recenterOnGps(): void {
    const t = this.gpsCoords || this.homeCoords;
    if (t && validCoords(t)) this.setView(t, 17);
  }

  public fitWalkingBounds(): void {
    const map = this.mapInstance;
    if (!map || this.isDestroyed) return;
    const pts: LatLngTuple[] = [];
    if (validCoords(this.homeCoords)) pts.push([this.homeCoords!.latitude, this.homeCoords!.longitude]);
    if (this.pickupStop && validCoords(this.pickupStop)) pts.push([this.pickupStop.latitude, this.pickupStop.longitude]);
    fitToPoints(map, pts, { maxZoom: 16, padding: 50 });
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

  /** GOOGLE_STREETS = street map in the app theme, CARTO_DARK = dark street map, GOOGLE_HYBRID = street map (no free satellite). */
  public setTileTheme(theme: Theme, force = false): void {
    if (!this.mapInstance || this.isDestroyed) return;
    if (!force && this.theme === theme) return;
    this.theme = theme;
    setMapTheme(this.mapInstance, this.mapTheme(theme));
  }

  public fitCorridorBounds(): void {
    const map = this.mapInstance;
    if (!map || this.isDestroyed) return;
    const pts: LatLngTuple[] = [...(this.corridor?.getPath() || [])];
    if (validCoords(this.homeCoords)) pts.push([this.homeCoords!.latitude, this.homeCoords!.longitude]);
    if (validCoords(this.busLocation)) pts.push([Number(this.busLocation.latitude), Number(this.busLocation.longitude)]);
    if (pts.length >= 2) fitToPoints(map, pts, { maxZoom: 15, padding: 45 });
    else this.fitWalkingBounds();
  }

  private drawHome() {
    const lib = this.lib;
    const map = this.mapInstance;
    if (!lib || !map || !validCoords(this.homeCoords)) return;
    if (!this.homeMarker) {
      this.homeMarker = createPin(lib, map, { position: this.homeCoords!, iconUrl: createHomePinMarkerSvgUri(), width: 44, anchor: [22, 44], title: "Your home", zIndex: 1500 });
    } else this.homeMarker.setPosition(this.homeCoords!);
  }

  private updateWalk(distMeters?: number, walkMins?: number) {
    const stop = this.pickupStop;
    if (!this.lib || !this.mapInstance || !validCoords(this.homeCoords) || !stop || !validCoords(stop)) {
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
    this.busPopup?.remove();
    this.routeDots = [];
    this.corridor = null;
    this.walkLine = null;
    this.walkLabel = null;
    this.homeMarker = this.stopMarker = this.busMarker = this.gpsMarker = null;
    // map.remove() in the base class removes every marker, layer and popup.
    super.destroy();
  }
}

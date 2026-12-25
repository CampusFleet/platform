/**
 * MapLibre GL JS helpers for every map on the website (replaces the Google Maps JavaScript API).
 * Free vector tiles from OpenFreeMap (no key, no per-load cost). Plain functions only.
 *
 * - Style: NEXT_PUBLIC_MAP_STYLE_URL (light) and NEXT_PUBLIC_MAP_STYLE_DARK_URL (dark); dark mode has a
 *   pure-black background. "auto" follows the `dark` class on <html> while the map is open.
 * - Attribution (OpenFreeMap, OpenMapTiles, OpenStreetMap) is always shown, never collapsed.
 * - The library is loaded with a dynamic import (browser only, no SSR). Its web worker is served from our
 *   own origin (/vendor/, copied by tools/copy-maplibre-worker.mjs) so the CSP stays `worker-src 'self' blob:`.
 * - Our sources and layers all start with "cf-" and survive a style (theme) switch.
 *
 * The pure helpers at the top (style choice, bounds, area polygon, path distance) have no browser
 * dependency and are unit-tested in src/test/maplibre-helpers.test.ts.
 */
import "maplibre-gl/dist/maplibre-gl.css";
import type {
  GeoJSONSource,
  LayerSpecification,
  Map as MLMap,
  Marker,
  MapMouseEvent,
  Popup,
  StyleSpecification,
} from "maplibre-gl";
import { escapeHtml } from "./corridor-stops";

export type { MLMap };
export type MapLib = typeof import("maplibre-gl");
/** [latitude, longitude], the order the rest of the app uses. MapLibre itself wants [lng, lat]. */
export type LatLngTuple = [number, number];
export interface LatLng {
  latitude: number;
  longitude: number;
}

/* ───────────────────────────── Pure helpers ───────────────────────────── */

export { escapeHtml };

export const DEFAULT_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
export const DEFAULT_DARK_STYLE_URL = "https://tiles.openfreemap.org/styles/dark";
/** Brand colours (design.md): violet primary, pure-black dark mode. */
export const BRAND = {
  violet: "#7c3aed",
  violetDark: "#5b21b6",
  violetLight: "#a78bfa",
  walk: "#059669",
  depot: "#64748b",
  traveled: "#94a3b8",
  black: "#000000",
} as const;

export type MapMode = "light" | "dark";
/** Old Google theme names are still accepted so callers keep their props. */
export type MapTheme = MapMode | "auto" | "GOOGLE_STREETS" | "CARTO_VOYAGER" | "CARTO_DARK" | "GOOGLE_HYBRID" | "AUTO";

/** Style URLs from the environment (NEXT_PUBLIC_* are inlined at build time, so read them literally). */
export function mapStyleUrls(env: { light?: string | null; dark?: string | null } = {
  light: process.env.NEXT_PUBLIC_MAP_STYLE_URL,
  dark: process.env.NEXT_PUBLIC_MAP_STYLE_DARK_URL,
}): { light: string; dark: string } {
  const clean = (v: string | null | undefined) => (typeof v === "string" && /^https:\/\//i.test(v.trim()) ? v.trim() : "");
  return { light: clean(env.light) || DEFAULT_STYLE_URL, dark: clean(env.dark) || DEFAULT_DARK_STYLE_URL };
}

/**
 * Light or dark for a theme. "auto", "AUTO" and the default street names follow the app theme;
 * "CARTO_DARK" / "dark" force dark; "light" forces light. GOOGLE_HYBRID (satellite) has no free source,
 * so it is the street map.
 */
export function resolveMapMode(theme: MapTheme | undefined, documentIsDark: boolean): MapMode {
  if (theme === "dark" || theme === "CARTO_DARK") return "dark";
  if (theme === "light") return "light";
  return documentIsDark ? "dark" : "light";
}

export function styleUrlFor(mode: MapMode, urls = mapStyleUrls()): string {
  return mode === "dark" ? urls.dark : urls.light;
}

/** Pure-black dark mode: background layers become #000 (the rest of the dark style is unchanged). */
export function applyPureBlack(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.map((l) =>
      l.type === "background" ? ({ ...l, paint: { ...(l.paint || {}), "background-color": BRAND.black } } as LayerSpecification) : l
    ),
  };
}

export const toLngLat = (p: LatLngTuple): [number, number] => [p[1], p[0]];
export const llToLngLat = (c: LatLng): [number, number] => [Number(c.longitude), Number(c.latitude)];

/** [[west, south], [east, north]] around the points, or null when there are none. Invalid points are skipped. */
export function boundsOf(points: LatLngTuple[]): [[number, number], [number, number]] | null {
  let s = Infinity, w = Infinity, n = -Infinity, e = -Infinity;
  for (const [lat, lng] of points) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    s = Math.min(s, lat);
    n = Math.max(n, lat);
    w = Math.min(w, lng);
    e = Math.max(e, lng);
  }
  if (!Number.isFinite(s)) return null;
  return [[w, s], [e, n]];
}

/** Padding that still leaves room on a small map (MapLibre ignores a fit whose padding is larger than the map). */
export function safePadding(
  pad: number | { top: number; right: number; bottom: number; left: number },
  width: number,
  height: number
) {
  const p = typeof pad === "number" ? { top: pad, right: pad, bottom: pad, left: pad } : pad;
  const fx = width > 0 ? Math.min(1, (width * 0.8) / Math.max(1, p.left + p.right)) : 1;
  const fy = height > 0 ? Math.min(1, (height * 0.8) / Math.max(1, p.top + p.bottom)) : 1;
  return { top: Math.floor(p.top * fy), bottom: Math.floor(p.bottom * fy), left: Math.floor(p.left * fx), right: Math.floor(p.right * fx) };
}

const EARTH_R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversineMeters(a: LatLngTuple, b: LatLngTuple): number {
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Closed GeoJSON ring approximating a circle (area / geofence) of `radiusM` metres around `center`. */
export function circlePolygon(center: LatLng, radiusM: number, steps = 64): GeoJSON.Feature<GeoJSON.Polygon> {
  const lat = rad(center.latitude);
  const lng = rad(center.longitude);
  const d = Math.max(0, radiusM) / EARTH_R;
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const brg = (2 * Math.PI * (i % steps)) / steps;
    const lat2 = Math.asin(Math.sin(lat) * Math.cos(d) + Math.cos(lat) * Math.sin(d) * Math.cos(brg));
    const lng2 = lng + Math.atan2(Math.sin(brg) * Math.sin(d) * Math.cos(lat), Math.cos(d) - Math.sin(lat) * Math.sin(lat2));
    ring.push([Number(((lng2 * 180) / Math.PI).toFixed(7)), Number(((lat2 * 180) / Math.PI).toFixed(7))]);
  }
  return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ring] } };
}

/** Index of the path vertex closest to `point` (replaces google.maps.geometry for the travelled / upcoming split). */
export function nearestPathIndex(path: LatLngTuple[], point: LatLngTuple): number {
  let best = 0;
  let min = Infinity;
  for (let i = 0; i < path.length; i++) {
    const d = haversineMeters(path[i], point);
    if (d < min) {
      min = d;
      best = i;
    }
  }
  return best;
}

export function lineFeature(path: LatLngTuple[]): GeoJSON.Feature<GeoJSON.LineString> {
  return { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: path.map(toLngLat) } };
}

/* ───────────────────────────── Loading ───────────────────────────── */

let libPromise: Promise<MapLib> | null = null;

/** Load MapLibre once per page (browser only). The worker comes from /vendor/ on our origin. */
export function loadMapLibre(): Promise<MapLib> {
  if (typeof window === "undefined") return Promise.reject(new Error("The map runs in the browser only."));
  if (libPromise) return libPromise;
  libPromise = import("maplibre-gl").then((mod) => {
    const lib = ((mod as any).default?.Map ? (mod as any).default : mod) as MapLib;
    lib.setWorkerUrl(`${window.location.origin}/vendor/maplibre-gl-worker-${lib.getVersion()}.js`);
    return lib;
  });
  libPromise.catch(() => (libPromise = null));
  return libPromise;
}

export function documentIsDark(): boolean {
  return typeof document !== "undefined" && document.documentElement.classList.contains("dark");
}

interface MapState {
  theme: MapTheme;
  mode: MapMode;
  observer?: MutationObserver;
  /** Ordered "cf-" layer ids with their z value (higher draws on top). */
  layers: { id: string; z: number }[];
  /** Map clicks right after a marker drag are ignored (the drag's mouseup lands on the map). */
  suppressClickUntil: number;
}
const states = new WeakMap<MLMap, MapState>();
const stateOf = (map: MLMap): MapState => {
  let s = states.get(map);
  if (!s) {
    s = { theme: "auto", mode: "light", layers: [], suppressClickUntil: 0 };
    states.set(map, s);
  }
  return s;
};

/** Keeps our "cf-" sources and layers when the base style changes; makes dark backgrounds pure black. */
function carryOver(mode: MapMode) {
  return (previous: StyleSpecification | undefined, next: StyleSpecification): StyleSpecification => {
    const base = mode === "dark" ? applyPureBlack(next) : next;
    if (!previous) return base;
    const sources = { ...base.sources };
    for (const [id, src] of Object.entries(previous.sources || {})) if (id.startsWith("cf-")) sources[id] = src;
    const ours = (previous.layers || []).filter((l) => l.id.startsWith("cf-"));
    return { ...base, sources, layers: [...base.layers.filter((l) => !l.id.startsWith("cf-")), ...ours] };
  };
}

export interface LoadMapOptions {
  center: LatLng;
  zoom: number;
  theme?: MapTheme;
  /** Show + / − buttons (bottom right). */
  navigation?: boolean;
  minZoom?: number;
  maxZoom?: number;
  /** Checked before the map is built: a component unmounted while the library loaded gets no map. */
  isCancelled?: () => boolean;
}

/** Thrown by loadMap when `isCancelled()` was true; callers ignore it. */
export class MapLoadCancelled extends Error {
  constructor() {
    super("cancelled");
    this.name = "MapLoadCancelled";
  }
}
export const isMapLoadCancelled = (e: unknown) => e instanceof Error && e.name === "MapLoadCancelled";

/**
 * Create a map in `container` and resolve once the style has loaded (so layers can be added).
 * Rejects when WebGL is missing or the style cannot be fetched.
 * The map lives in its own child element, so a second map in the same box (React strict mode) never clashes.
 */
export async function loadMap(container: HTMLElement, opts: LoadMapOptions): Promise<{ lib: MapLib; map: MLMap }> {
  const lib = await loadMapLibre();
  if (opts.isCancelled?.()) throw new MapLoadCancelled();
  const theme = opts.theme ?? "auto";
  const mode = resolveMapMode(theme, documentIsDark());
  if (getComputedStyle(container).position === "static") container.style.position = "relative";
  const root = document.createElement("div");
  root.className = "cf-map-root";
  root.style.cssText = "position:absolute;inset:0";
  container.appendChild(root);
  let map: MLMap;
  try {
    map = new lib.Map({
      container: root,
      style: styleUrlFor(mode),
      transformStyle: carryOver(mode),
      center: llToLngLat(opts.center),
      zoom: opts.zoom,
      minZoom: opts.minZoom,
      maxZoom: opts.maxZoom ?? 19,
      attributionControl: { compact: false },
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      keyboard: true,
    });
  } catch (e) {
    root.remove();
    throw e;
  }
  map.once("remove", () => root.remove());
  map.touchZoomRotate.disableRotation();
  const st = stateOf(map);
  st.theme = theme;
  st.mode = mode;
  if (opts.navigation) map.addControl(new lib.NavigationControl({ showCompass: false }), "bottom-right");
  ensureArrowImage(map);
  map.on("styleimagemissing", (e: { id: string }) => {
    if (e.id === ARROW_IMAGE) ensureArrowImage(map);
  });
  watchDocumentTheme(map);
  await new Promise<void>((resolve, reject) => {
    if (map.loaded()) return resolve();
    // Only a failed style is fatal; a missing tile before the first frame is not.
    const onError = (e: { error?: { message?: string } }) => {
      if (map.isStyleLoaded()) return;
      map.off("error", onError);
      map.off("load", onLoad);
      try {
        map.remove();
      } catch {}
      reject(new Error(e?.error?.message ? `the map style could not load (${e.error.message})` : "the map style could not load"));
    };
    const onLoad = () => {
      map.off("error", onError);
      resolve();
    };
    map.once("load", onLoad);
    map.on("error", onError);
  });
  return { lib, map };
}

/** Switch light / dark / auto without losing our layers. Markers are DOM elements and stay as they are. */
export function setMapTheme(map: MLMap, theme: MapTheme): void {
  const st = stateOf(map);
  st.theme = theme;
  const mode = resolveMapMode(theme, documentIsDark());
  if (mode === st.mode) return;
  st.mode = mode;
  map.setStyle(styleUrlFor(mode), { transformStyle: carryOver(mode) });
}

function watchDocumentTheme(map: MLMap) {
  if (typeof MutationObserver === "undefined" || typeof document === "undefined") return;
  const st = stateOf(map);
  st.observer?.disconnect();
  st.observer = new MutationObserver(() => {
    if (st.theme === "dark" || st.theme === "light" || st.theme === "CARTO_DARK") return;
    setMapTheme(map, st.theme);
  });
  st.observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  map.once("remove", () => st.observer?.disconnect());
}

/** Shown inside the map box when the map cannot load (instead of a blank area). */
export function showMapError(container: HTMLElement, message: string) {
  container.innerHTML = "";
  const box = document.createElement("div");
  box.setAttribute("role", "status");
  box.style.cssText =
    "display:flex;align-items:center;justify-content:center;height:100%;min-height:160px;padding:16px;text-align:center;font:500 14px Inter,-apple-system,Segoe UI,Roboto,sans-serif;color:#64748b;border-radius:inherit";
  box.textContent = `Map unavailable: ${message}`;
  container.appendChild(box);
}

/* ───────────────────────────── Camera ───────────────────────────── */

export function fitToPoints(
  map: MLMap,
  points: LatLngTuple[],
  opts: { maxZoom?: number; padding?: number | { top: number; right: number; bottom: number; left: number }; animate?: boolean } = {}
): void {
  const valid = points.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (valid.length === 0) return;
  const maxZoom = opts.maxZoom ?? 16;
  const duration = opts.animate === false ? 0 : 400;
  if (valid.length === 1) {
    map.easeTo({ center: toLngLat(valid[0]), zoom: maxZoom, duration });
    return;
  }
  const b = boundsOf(valid)!;
  const c = map.getContainer();
  map.fitBounds(b, { padding: safePadding(opts.padding ?? 48, c.clientWidth, c.clientHeight), maxZoom, duration });
}

/** Map click that ignores clicks on markers / popups and right after a marker drag (Google behaviour). */
export function onMapClick(map: MLMap, handler: (lat: number, lng: number, e: MapMouseEvent) => void): () => void {
  const fn = (e: MapMouseEvent) => {
    const t = e.originalEvent?.target as Element | null;
    if (t && typeof t.closest === "function" && t.closest(".maplibregl-marker, .maplibregl-popup")) return;
    if (Date.now() < stateOf(map).suppressClickUntil) return;
    handler(Number(e.lngLat.lat.toFixed(6)), Number(e.lngLat.lng.toFixed(6)), e);
  };
  map.on("click", fn);
  return () => map.off("click", fn);
}

/* ───────────────────────────── Markers ───────────────────────────── */

export interface PinMarker {
  marker: Marker;
  el: HTMLElement;
  setPosition(c: LatLng | LatLngTuple): void;
  getPosition(): LatLng;
  /** New SVG/data-URI icon. `anchor` is the pixel inside the icon that sits on the coordinate (default centre). */
  setIcon(url: string, width: number, height?: number, anchor?: [number, number]): void;
  setTitle(title: string): void;
  setZIndex(z: number): void;
  setVisible(v: boolean): void;
  setDraggable(d: boolean): void;
  remove(): void;
}

export interface PinOptions {
  position: LatLng | LatLngTuple;
  /** data: URI or URL of the icon image. */
  iconUrl?: string;
  /** Your own element instead of an image (e.g. a text pill). */
  element?: HTMLElement;
  width?: number;
  height?: number;
  anchor?: [number, number];
  title?: string;
  zIndex?: number;
  draggable?: boolean;
  onClick?: () => void;
  onDrag?: (c: LatLng) => void;
  onDragEnd?: (c: LatLng) => void;
  /** No pointer events (labels, halos). */
  passive?: boolean;
}

const toLL = (c: LatLng | LatLngTuple): [number, number] => (Array.isArray(c) ? toLngLat(c) : llToLngLat(c));

/** HTML marker with an image (our SVG pins) or a custom element. Clickable pins get a button role and keyboard access. */
export function createPin(lib: MapLib, map: MLMap, o: PinOptions): PinMarker {
  const el = document.createElement("div");
  el.className = "cf-pin";
  let img: HTMLImageElement | null = null;
  let anchor: [number, number] = [0, 0];
  const applyIcon = (url: string, w: number, h = w, a?: [number, number]) => {
    if (!img) {
      img = document.createElement("img");
      img.alt = "";
      img.draggable = false;
      img.style.display = "block";
      img.style.pointerEvents = "none";
      el.appendChild(img);
    }
    img.src = url;
    img.width = w;
    img.height = h;
    anchor = a ?? [w / 2, h / 2];
  };
  if (o.element) {
    el.appendChild(o.element);
    anchor = o.anchor ?? [0, 0];
  } else if (o.iconUrl) applyIcon(o.iconUrl, o.width ?? 32, o.height, o.anchor);
  if (o.zIndex != null) el.style.zIndex = String(o.zIndex);
  if (o.passive) el.style.pointerEvents = "none";
  const setTitle = (t: string) => {
    el.title = t;
    if (o.onClick || o.draggable) el.setAttribute("aria-label", t);
  };
  if (o.title) setTitle(o.title);
  if (o.onClick) {
    el.setAttribute("role", "button");
    el.tabIndex = 0;
    el.style.cursor = "pointer";
    el.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        o.onClick?.();
      }
    });
  }
  const marker = new lib.Marker({ element: el, anchor: o.element && !o.anchor ? "center" : "top-left", offset: o.element && !o.anchor ? [0, 0] : [-anchor[0], -anchor[1]], draggable: Boolean(o.draggable), subpixelPositioning: true })
    .setLngLat(toLL(o.position))
    .addTo(map);
  let dragging = false;
  const pos = (): LatLng => {
    const p = marker.getLngLat();
    return { latitude: Number(p.lat.toFixed(6)), longitude: Number(p.lng.toFixed(6)) };
  };
  marker.on("click", () => {
    if (!dragging) o.onClick?.();
  });
  marker.on("dragstart", () => {
    dragging = true;
  });
  marker.on("drag", () => o.onDrag?.(pos()));
  marker.on("dragend", () => {
    stateOf(map).suppressClickUntil = Date.now() + 350;
    setTimeout(() => (dragging = false), 0);
    o.onDragEnd?.(pos());
  });
  return {
    marker,
    el,
    setPosition: (c) => marker.setLngLat(toLL(c)),
    getPosition: pos,
    setIcon: (url, w, h, a) => {
      applyIcon(url, w, h, a);
      marker.setOffset([-anchor[0], -anchor[1]]);
    },
    setTitle,
    setZIndex: (z) => (el.style.zIndex = String(z)),
    setVisible: (v) => (el.style.display = v ? "" : "none"),
    setDraggable: (d) => {
      marker.setDraggable(d);
      el.style.cursor = d ? "grab" : o.onClick ? "pointer" : "";
    },
    remove: () => marker.remove(),
  };
}

/** Small dark pill with text (e.g. "450 m · 6 min walk"). Text is set with textContent, never HTML. */
export function pillElement(text: string, bg = "#0f172a"): HTMLElement {
  const el = document.createElement("div");
  el.textContent = text.length > 34 ? `${text.slice(0, 33)}…` : text;
  el.style.cssText = `background:${bg};color:#fff;font:700 12px Inter,-apple-system,Segoe UI,Roboto,sans-serif;padding:3px 10px;border-radius:999px;border:1px solid rgba(255,255,255,.35);white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.25);opacity:.95`;
  return el;
}

/** White dot with a coloured ring (intermediate route stops). */
export function routeDotElement(color: string = BRAND.violet): HTMLElement {
  const el = document.createElement("div");
  el.style.cssText = `width:10px;height:10px;border-radius:50%;background:#fff;border:2.5px solid ${color};box-sizing:content-box`;
  return el;
}

/* ───────────────────────────── Popups ───────────────────────────── */

/**
 * One popup per map (like a Google InfoWindow). `html` must already be escaped: build it with escapeHtml()
 * for every value that comes from data.
 */
export function createInfoPopup(lib: MapLib, map: MLMap, opts: { maxWidth?: string; closeOnMapClick?: boolean } = {}): Popup {
  // closeOnClick is off: MapLibre would close the popup in the same click that opened it from a marker.
  const popup = new lib.Popup({ closeButton: true, closeOnClick: false, maxWidth: opts.maxWidth ?? "300px", className: "cf-popup", offset: 14 });
  if (opts.closeOnMapClick !== false) onMapClick(map, () => popup.remove());
  return popup;
}

export function openPopup(popup: Popup, map: MLMap, at: LatLng | LatLngTuple, html: string): void {
  popup.setLngLat(toLL(at)).setHTML(html).addTo(map);
}

/* ───────────────────────────── Lines and areas ───────────────────────────── */

const ARROW_IMAGE = "cf-arrow";

function ensureArrowImage(map: MLMap) {
  if (typeof document === "undefined" || map.hasImage(ARROW_IMAGE)) return;
  const size = 24;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) return;
  ctx.beginPath();
  ctx.moveTo(6, 5);
  ctx.lineTo(19, 12);
  ctx.lineTo(6, 19);
  ctx.closePath();
  ctx.fillStyle = BRAND.violetDark;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.fill();
  ctx.stroke();
  map.addImage(ARROW_IMAGE, ctx.getImageData(0, 0, size, size), { pixelRatio: 2 });
}

/** Add a layer in z order among our own layers (higher z draws on top), above the base map. */
function addOrdered(map: MLMap, layer: LayerSpecification, z: number) {
  const st = stateOf(map);
  const before = st.layers.find((l) => l.z > z && map.getLayer(l.id))?.id;
  map.addLayer(layer, before);
  st.layers = [...st.layers.filter((l) => l.id !== layer.id), { id: layer.id, z }].sort((a, b) => a.z - b.z);
}

function removeLayers(map: MLMap, ids: string[], sourceId: string) {
  const st = stateOf(map);
  try {
    for (const id of ids) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(sourceId)) map.removeSource(sourceId);
  } catch {
    // The map may already be removed.
  }
  st.layers = st.layers.filter((l) => !ids.includes(l.id));
}

export interface LineStyle {
  color: string;
  width: number;
  opacity?: number;
  /** Dash pattern in line widths, e.g. [2, 2] dashed, [0, 2] dotted (round caps). */
  dash?: number[];
  casing?: { color: string; width: number; opacity?: number };
  /** Direction arrows along the line. */
  arrows?: boolean;
  z: number;
}

/** Line styles in the brand look. */
export const LINE_STYLES = {
  /** Revenue route: solid brand violet with a white casing. */
  route: { color: BRAND.violet, width: 5, opacity: 0.95, casing: { color: "#ffffff", width: 9, opacity: 0.95 }, z: 10 },
  /** Depot (deadhead) leg: dashed, never counted in km / min. */
  depot: { color: BRAND.depot, width: 3, opacity: 0.85, dash: [2, 1.6], z: 5 },
  /** Walking path: dotted green. */
  walk: { color: BRAND.walk, width: 4, opacity: 1, dash: [0, 1.8], z: 20 },
  /** Part of the route already driven. */
  traveled: { color: BRAND.traveled, width: 4, opacity: 0.85, z: 8 },
} satisfies Record<string, LineStyle>;

export interface LineHandle {
  setPath(path: LatLngTuple[]): void;
  getPath(): LatLngTuple[];
  setVisible(v: boolean): void;
  remove(): void;
}

let seq = 0;
const nextId = (kind: string) => `cf-${kind}-${++seq}`;

export function addLine(map: MLMap, path: LatLngTuple[], style: LineStyle): LineHandle {
  const id = nextId("line");
  let current = path.slice();
  map.addSource(id, { type: "geojson", data: lineFeature(current) });
  const ids: string[] = [];
  const layout = { "line-cap": "round", "line-join": "round" } as const;
  if (style.casing) {
    ids.push(`${id}-casing`);
    addOrdered(map, { id: `${id}-casing`, type: "line", source: id, layout, paint: { "line-color": style.casing.color, "line-width": style.casing.width, "line-opacity": style.casing.opacity ?? 1 } }, style.z - 0.1);
  }
  ids.push(id);
  addOrdered(
    map,
    { id, type: "line", source: id, layout, paint: { "line-color": style.color, "line-width": style.width, "line-opacity": style.opacity ?? 1, ...(style.dash ? { "line-dasharray": style.dash } : {}) } },
    style.z
  );
  if (style.arrows) {
    ids.push(`${id}-arrows`);
    addOrdered(
      map,
      {
        id: `${id}-arrows`,
        type: "symbol",
        source: id,
        layout: { "symbol-placement": "line", "symbol-spacing": 110, "icon-image": ARROW_IMAGE, "icon-size": 0.9, "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-rotation-alignment": "map" },
      },
      style.z + 0.1
    );
  }
  return {
    setPath(next) {
      current = next.slice();
      (map.getSource(id) as GeoJSONSource | undefined)?.setData(lineFeature(current));
    },
    getPath: () => current.slice(),
    setVisible(v) {
      for (const l of ids) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", v ? "visible" : "none");
    },
    remove: () => removeLayers(map, ids, id),
  };
}

export interface AreaStyle {
  color: string;
  fillOpacity?: number;
  strokeColor?: string;
  strokeWidth?: number;
  strokeOpacity?: number;
  z?: number;
}

export interface AreaHandle {
  setCenter(c: LatLng): void;
  setRadius(m: number): void;
  setVisible(v: boolean): void;
  remove(): void;
}

/** Circular area / geofence drawn as a GeoJSON polygon (fill + outline). */
export function addArea(map: MLMap, center: LatLng, radiusM: number, style: AreaStyle): AreaHandle {
  const id = nextId("area");
  let c = center;
  let r = radiusM;
  map.addSource(id, { type: "geojson", data: circlePolygon(c, r) });
  const z = style.z ?? 2;
  addOrdered(map, { id: `${id}-fill`, type: "fill", source: id, paint: { "fill-color": style.color, "fill-opacity": style.fillOpacity ?? 0.15 } }, z);
  addOrdered(
    map,
    { id: `${id}-line`, type: "line", source: id, paint: { "line-color": style.strokeColor ?? style.color, "line-width": style.strokeWidth ?? 2, "line-opacity": style.strokeOpacity ?? 1 } },
    z + 0.05
  );
  const ids = [`${id}-fill`, `${id}-line`];
  const update = () => (map.getSource(id) as GeoJSONSource | undefined)?.setData(circlePolygon(c, r));
  return {
    setCenter(next) {
      c = next;
      update();
    },
    setRadius(m) {
      r = m;
      update();
    },
    setVisible(v) {
      for (const l of ids) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", v ? "visible" : "none");
    },
    remove: () => removeLayers(map, ids, id),
  };
}

export interface PointLayerHandle {
  layerId: string;
  setData(fc: GeoJSON.FeatureCollection<GeoJSON.Point>): void;
  setVisible(v: boolean): void;
  remove(): void;
}

/**
 * Many small dots (e.g. student homes) as one circle layer: faster than hundreds of HTML markers.
 * Feature properties: `color`, `radius` (px), `ring` (outer ring radius in px, 0 = none), `sort` (higher on top).
 */
export function addPointLayer(map: MLMap, z = 4): PointLayerHandle {
  const id = nextId("points");
  map.addSource(id, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  addOrdered(
    map,
    {
      id: `${id}-ring`,
      type: "circle",
      source: id,
      paint: { "circle-radius": ["coalesce", ["get", "ring"], 0], "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": ["get", "color"], "circle-stroke-width": ["case", [">", ["coalesce", ["get", "ring"], 0], 0], 1.8, 0], "circle-stroke-opacity": 0.6 },
    },
    z - 0.05
  );
  addOrdered(
    map,
    { id, type: "circle", source: id, layout: { "circle-sort-key": ["coalesce", ["get", "sort"], 0] }, paint: { "circle-radius": ["coalesce", ["get", "radius"], 7], "circle-color": ["get", "color"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } },
    z
  );
  const ids = [`${id}-ring`, id];
  return {
    layerId: id,
    setData: (fc) => (map.getSource(id) as GeoJSONSource | undefined)?.setData(fc),
    setVisible(v) {
      for (const l of ids) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", v ? "visible" : "none");
    },
    remove: () => removeLayers(map, ids, id),
  };
}

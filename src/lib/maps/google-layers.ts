/**
 * Shared Google Maps JavaScript API helpers for the map controllers (replaces Leaflet).
 * Plain functions only. Uses the official loader with NEXT_PUBLIC_GOOGLE_MAPS_API_KEY; every map
 * layer comes from the Maps JavaScript API (no direct tile URLs, which Google's terms do not allow).
 */
import type { MapCoordinates } from "./BaseMapController";

export type LatLngTuple = [number, number];

let loading: Promise<typeof google> | null = null;

/** Load the Maps JavaScript API once per page. Rejects when no key is configured. */
export function loadGoogleMaps(): Promise<typeof google> {
  if (typeof window === "undefined") return Promise.reject(new Error("Google Maps runs in the browser only."));
  if ((window as any).google?.maps?.Map) return Promise.resolve((window as any).google);
  if (loading) return loading;
  const key = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";
  if (!key) return Promise.reject(new Error("Google Maps key (NEXT_PUBLIC_GOOGLE_MAPS_API_KEY) is not set."));
  loading = (async () => {
    const { setOptions, importLibrary } = await import("@googlemaps/js-api-loader");
    setOptions({ key, v: "weekly" });
    await Promise.all([importLibrary("maps"), importLibrary("marker"), importLibrary("geometry")]);
    return (window as any).google as typeof google;
  })();
  loading.catch(() => (loading = null));
  return loading;
}

/** Shown inside the map box when Google Maps cannot load (instead of a blank area). */
export function showMapError(container: HTMLElement, message: string) {
  container.innerHTML = "";
  const box = document.createElement("div");
  box.style.cssText =
    "display:flex;align-items:center;justify-content:center;height:100%;min-height:160px;padding:16px;text-align:center;font:600 12px -apple-system,Segoe UI,Roboto,sans-serif;color:#64748b;background:#f1f5f9;border-radius:inherit";
  box.textContent = `Map unavailable: ${message}`;
  container.appendChild(box);
}

export const ll = (c: MapCoordinates | { latitude: number; longitude: number }) => ({ lat: Number(c.latitude), lng: Number(c.longitude) });
export const tupleToLl = ([lat, lng]: LatLngTuple) => ({ lat, lng });
export function validCoords<T extends { latitude?: number | string | null; longitude?: number | string | null }>(c: T | null | undefined): c is T & MapCoordinates {
  return Boolean(c) && c!.latitude != null && c!.longitude != null && Number.isFinite(Number(c!.latitude)) && Number.isFinite(Number(c!.longitude));
}

export function createMap(g: typeof google, container: HTMLElement, center: MapCoordinates, zoom: number) {
  return new g.maps.Map(container, {
    center: ll(center),
    zoom,
    disableDefaultUI: true,
    clickableIcons: false,
    gestureHandling: "greedy",
    keyboardShortcuts: false,
  });
}

/** Two-layer route line: white casing under a coloured line. */
export function createCorridor(g: typeof google, map: google.maps.Map, path: LatLngTuple[], color = "#2563EB") {
  const p = path.map(tupleToLl);
  const casing = new g.maps.Polyline({ map, path: p, strokeColor: "#FFFFFF", strokeOpacity: 0.95, strokeWeight: 8, zIndex: 10 });
  const line = new g.maps.Polyline({ map, path: p, strokeColor: color, strokeOpacity: 0.95, strokeWeight: 5, zIndex: 11 });
  return {
    setPath(next: LatLngTuple[]) {
      casing.setPath(next.map(tupleToLl));
      line.setPath(next.map(tupleToLl));
    },
    getPath(): LatLngTuple[] {
      return line.getPath().getArray().map((x) => [x.lat(), x.lng()] as LatLngTuple);
    },
    remove() {
      casing.setMap(null);
      line.setMap(null);
    },
  };
}
export type Corridor = ReturnType<typeof createCorridor>;

/** Dashed green walking line (Google draws dashes with repeated symbols). */
export function createWalkLine(g: typeof google, map: google.maps.Map, path: LatLngTuple[]) {
  return new g.maps.Polyline({
    map,
    path: path.map(tupleToLl),
    strokeOpacity: 0,
    zIndex: 20,
    icons: [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 1, strokeColor: "#10B981", strokeWeight: 3.5, scale: 3 }, offset: "0", repeat: "12px" }],
  });
}

function escapeXml(s: string) {
  return s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
}

/** Small pill with text, as a marker icon (used for labels such as "450 m · 6 min walk"). */
export function pillIcon(g: typeof google, text: string, bg = "#0f172a"): google.maps.Icon {
  const t = escapeXml(text.length > 34 ? `${text.slice(0, 33)}…` : text);
  const w = Math.max(48, Math.round(t.length * 6.6) + 22);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="24" viewBox="0 0 ${w} 24"><rect x="1" y="1" width="${w - 2}" height="22" rx="11" fill="${bg}" fill-opacity="0.92" stroke="#ffffff" stroke-opacity="0.35"/><text x="${w / 2}" y="16" text-anchor="middle" font-family="-apple-system,Segoe UI,Roboto,sans-serif" font-size="11" font-weight="700" fill="#ffffff">${t}</text></svg>`;
  return { url: "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg), anchor: new g.maps.Point(w / 2, 12), scaledSize: new g.maps.Size(w, 24) };
}

export function svgIcon(g: typeof google, uri: string, size: number, anchorBottom = false): google.maps.Icon {
  return { url: uri, scaledSize: new g.maps.Size(size, size), anchor: new g.maps.Point(size / 2, anchorBottom ? size : size / 2) };
}

/** Small white dot with a coloured ring for intermediate route stops. */
export function routeDotIcon(g: typeof google, color = "#2563EB"): google.maps.Symbol {
  return { path: g.maps.SymbolPath.CIRCLE, scale: 5, fillColor: "#FFFFFF", fillOpacity: 1, strokeColor: color, strokeWeight: 2.5 };
}

export function fitPoints(g: typeof google, map: google.maps.Map, points: LatLngTuple[], maxZoom = 16, padding = 48) {
  if (points.length === 0) return;
  if (points.length === 1) {
    map.panTo(tupleToLl(points[0]));
    map.setZoom(maxZoom);
    return;
  }
  const b = new g.maps.LatLngBounds();
  points.forEach((p) => b.extend(tupleToLl(p)));
  map.fitBounds(b, padding);
  g.maps.event.addListenerOnce(map, "idle", () => {
    if ((map.getZoom() ?? 0) > maxZoom) map.setZoom(maxZoom);
  });
}

export function midpoint(path: LatLngTuple[]): LatLngTuple {
  return path[Math.floor(path.length / 2)] || path[0];
}

/** Road geometry from our server (/api/geo/directions → Google Directions). Cached per key. */
const roadCache = new Map<string, { points: LatLngTuple[]; distanceMeters?: number; durationSeconds?: number }>();
export async function fetchRoad(mode: "walk" | "drive", coords: LatLngTuple[], signal?: AbortSignal) {
  const key = `${mode}:${coords.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(";")}`;
  const hit = roadCache.get(key);
  if (hit) return hit;
  const res = await fetch(`/api/geo/directions?mode=${mode}&coords=${encodeURIComponent(key.slice(mode.length + 1))}`, { signal });
  const data = await res.json();
  if (!data?.success || !Array.isArray(data.coordinates) || data.coordinates.length < 2) return null;
  const value = { points: data.coordinates as LatLngTuple[], distanceMeters: data.distanceMeters, durationSeconds: data.durationSeconds };
  roadCache.set(key, value);
  return value;
}

/** Ordered stop coordinates of a route (route.stops[] may carry the stop or only its id). */
export function routeStopsOrdered(route: { stops?: any[] } | null | undefined, catalog: { id: string; latitude: number; longitude: number; name?: string }[]) {
  const out: { id: string; name: string; latitude: number; longitude: number }[] = [];
  for (const rs of route?.stops || []) {
    const s = rs.stop || catalog.find((x) => x.id === (rs.stopId || rs.stop_id));
    if (s && validCoords(s)) out.push({ id: s.id, name: s.name || "Stop", latitude: Number(s.latitude), longitude: Number(s.longitude) });
  }
  return out;
}

export const straightMeters = (a: MapCoordinates, b: MapCoordinates) =>
  Math.round(Math.hypot((a.latitude - b.latitude) * 111000, (a.longitude - b.longitude) * 96000));

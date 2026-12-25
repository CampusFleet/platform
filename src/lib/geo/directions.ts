/**
 * Road geometry for /api/geo/directions (map lines). OSRM car (drive) or foot (walk) by default;
 * Google Routes only with ROUTING_PROVIDER=google. See docs/MAPS.md.
 */

import { createHash } from "crypto";
import { cacheGet, cacheSet } from "@/lib/redis";
import { osrmRoute, resolveOsrmEndpoint, type OsrmProfile } from "@/lib/geo/osrm";

export type DirectionsMode = "walk" | "drive";
export type DirectionsSource = "osrm" | "google";

export interface DirectionsResult {
  /** "osrm" | "google" | "osrm_cache" | "google_cache" | "fallback_waypoints" (client treats the last as "no road"). */
  provider: string;
  mode: DirectionsMode;
  coordinates: [number, number][];
  distanceMeters?: number;
  durationSeconds?: number;
}

interface CachedDirection {
  coordinates: [number, number][];
  distanceMeters: number;
  durationSeconds: number;
}

/** Two-point lookups (home → stop) are kept 30 days; stop paths (3+ points, a route's corridor) 365 days. */
export const DIRECTIONS_TTL_SECONDS = 30 * 24 * 60 * 60;
export const DIRECTIONS_PATH_TTL_SECONDS = 365 * 24 * 60 * 60;

/** 4 decimals ≈ 11 m: nearby homes share one cache entry. */
export function roundCoord(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

export function directionsCacheKey(source: DirectionsSource, mode: DirectionsMode, waypoints: [number, number][]): string {
  const norm = `${source}:${mode}:${waypoints.map(([la, ln]) => `${roundCoord(la).toFixed(4)},${roundCoord(ln).toFixed(4)}`).join(";")}`;
  return `geo:dir:v2:${createHash("sha256").update(norm).digest("hex").slice(0, 32)}`;
}

export function directionsProfile(mode: DirectionsMode): OsrmProfile {
  return mode === "walk" ? "foot" : "car";
}

/** google only when ROUTING_PROVIDER=google; haversine (or osrm with no usable endpoint) → null = straight lines. */
export function directionsSource(mode: DirectionsMode): DirectionsSource | null {
  const env = process.env.ROUTING_PROVIDER?.trim().toLowerCase();
  if (env === "google") return "google";
  if (env === "haversine") return null;
  return resolveOsrmEndpoint(directionsProfile(mode)) ? "osrm" : null;
}

/** Decodes Google's Encoded Polyline format into [latitude, longitude] pairs. */
export function decodeGooglePolyline(encoded: string): [number, number][] {
  const points: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let b: number;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    points.push([Number((lat / 1e5).toFixed(6)), Number((lng / 1e5).toFixed(6))]);
  }
  return points;
}

async function fromOsrm(mode: DirectionsMode, waypoints: [number, number][]): Promise<CachedDirection | null> {
  const endpoint = resolveOsrmEndpoint(directionsProfile(mode));
  if (!endpoint) return null;
  const route = await osrmRoute(
    endpoint,
    waypoints.map(([latitude, longitude]) => ({ latitude, longitude })),
    "geojson",
  );
  if (!route.coordinates || route.coordinates.length < 2) return null;
  return {
    coordinates: route.coordinates,
    distanceMeters: Math.round(route.distanceMeters),
    durationSeconds: Math.round(route.durationSeconds),
  };
}

async function fromGoogle(mode: DirectionsMode, waypoints: [number, number][]): Promise<CachedDirection | null> {
  const googleKey = process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  if (!googleKey) {
    console.warn("[geo/directions] ROUTING_PROVIDER=google but GOOGLE_MAPS_API_KEY is not set");
    return null;
  }
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://campusfleet.vercel.app").trim().replace(/\/+$/, "");
  // Google Routes API limits intermediate stops to 25
  let intermediates = waypoints.slice(1, -1);
  if (intermediates.length > 25) {
    const step = Math.ceil(intermediates.length / 25);
    intermediates = intermediates.filter((_, idx) => idx % step === 0).slice(0, 25);
  }
  const last = waypoints[waypoints.length - 1];
  const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": googleKey,
      "X-Goog-FieldMask": "routes.polyline.encodedPolyline,routes.distanceMeters,routes.duration",
      Referer: `${appUrl}/`,
    },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: waypoints[0][0], longitude: waypoints[0][1] } } },
      destination: { location: { latLng: { latitude: last[0], longitude: last[1] } } },
      intermediates: intermediates.map((w) => ({ location: { latLng: { latitude: w[0], longitude: w[1] } } })),
      travelMode: mode === "walk" ? "WALK" : "DRIVE",
      routingPreference: mode === "walk" ? undefined : "TRAFFIC_UNAWARE",
    }),
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) {
    console.warn(`[geo/directions] Google API returned ${res.status}`);
    return null;
  }
  const data = await res.json();
  const route = data?.routes?.[0];
  const decoded = route?.polyline?.encodedPolyline ? decodeGooglePolyline(route.polyline.encodedPolyline) : [];
  if (decoded.length < 2) return null;
  const durationSeconds =
    typeof route.duration === "string" ? parseInt(route.duration.replace(/\D/g, ""), 10) || 0 : Number(route.duration) || 0;
  return { coordinates: decoded, distanceMeters: Number(route.distanceMeters) || 0, durationSeconds };
}

/**
 * Road line through the waypoints ([lat, lng]). Coordinates are rounded to ~11 m before routing and caching,
 * so a cached answer is exactly what the same rounded request would compute. Never throws for provider errors:
 * returns the straight waypoints with provider "fallback_waypoints".
 */
export async function getDirections(mode: DirectionsMode, waypoints: [number, number][]): Promise<DirectionsResult> {
  const rounded = waypoints.map(([la, ln]) => [roundCoord(la), roundCoord(ln)] as [number, number]);
  const fallback: DirectionsResult = { provider: "fallback_waypoints", mode, coordinates: waypoints };
  const source = directionsSource(mode);
  if (!source) return fallback;

  const key = directionsCacheKey(source, mode, rounded);
  const cached = await cacheGet<CachedDirection>(key);
  if (cached && Array.isArray(cached.coordinates) && cached.coordinates.length >= 2) {
    return { provider: `${source}_cache`, mode, ...cached };
  }

  let fresh: CachedDirection | null = null;
  try {
    fresh = source === "google" ? await fromGoogle(mode, rounded) : await fromOsrm(mode, rounded);
  } catch (err) {
    console.warn(`[geo/directions] ${source} failed:`, (err as Error)?.message || err);
  }
  if (!fresh) return fallback;

  await cacheSet<CachedDirection>(key, fresh, rounded.length >= 3 ? DIRECTIONS_PATH_TTL_SECONDS : DIRECTIONS_TTL_SECONDS);
  return { provider: source, mode, ...fresh };
}

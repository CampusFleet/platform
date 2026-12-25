/**
 * OSRM client (free, OpenStreetMap data). See docs/MAPS.md.
 *
 * Endpoints:
 *   OSRM_CAR_URL   self-hosted car profile, e.g. https://osrm.example.org/car  (legacy name: OSRM_BASE_URL)
 *   OSRM_FOOT_URL  self-hosted foot profile, e.g. https://osrm.example.org/foot
 * When unset, development uses the FOSSGIS public demo servers (router.project-osrm.org for car,
 * routing.openstreetmap.de/routed-foot for foot). Their policy allows only reasonable non-commercial use at
 * <= 1 request/s with no uptime guarantee, so production never uses them: callers get `null` and fall
 * back to the haversine estimate (logged once).
 * OSRM_SHARED_SECRET (optional) is sent as `X-OSRM-Secret` to self-hosted endpoints only.
 */

import { waitForGlobalSlot } from "@/lib/geo/rate-limit";

export type OsrmProfile = "car" | "foot";

export interface OsrmEndpoint {
  profile: OsrmProfile;
  /** Base URL without trailing slash; requests go to `<baseUrl>/route/v1/<profile>/...`. */
  baseUrl: string;
  isPublicDemo: boolean;
}

export interface LatLng {
  latitude: number;
  longitude: number;
}

export const PUBLIC_OSRM_URLS: Record<OsrmProfile, string> = {
  car: "https://router.project-osrm.org",
  foot: "https://routing.openstreetmap.de/routed-foot",
};

const PUBLIC_HOSTS = ["router.project-osrm.org", "routing.openstreetmap.de"];

/** Largest table tile per axis. Self-hosted osrm-routed must run with --max-table-size >= 200 (see infra/osrm). */
export const OSRM_TABLE_AXIS_SELF_HOSTED = 100;
export const OSRM_TABLE_AXIS_PUBLIC = 25;

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production";
}

function isPublicDemoUrl(url: string): boolean {
  try {
    return PUBLIC_HOSTS.includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

const warned = new Set<string>();
function warnOnce(key: string, message: string) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(message);
}

/** Resolves the OSRM endpoint for a profile, or null when none may be used (production without a self-hosted URL). */
export function resolveOsrmEndpoint(profile: OsrmProfile): OsrmEndpoint | null {
  const configured = (
    profile === "car" ? process.env.OSRM_CAR_URL || process.env.OSRM_BASE_URL : process.env.OSRM_FOOT_URL
  )?.trim().replace(/\/+$/, "");

  if (configured) {
    const isPublicDemo = isPublicDemoUrl(configured);
    if (isPublicDemo && isProductionRuntime()) {
      warnOnce(
        `public-${profile}`,
        `[osrm] ${profile} URL points at a public demo server, which forbids production use. Using the haversine estimate. Set a self-hosted OSRM_${profile.toUpperCase()}_URL.`,
      );
      return null;
    }
    return { profile, baseUrl: configured, isPublicDemo };
  }

  if (isProductionRuntime()) {
    warnOnce(
      `missing-${profile}`,
      `[osrm] OSRM_${profile.toUpperCase()}_URL is not set. Production uses the haversine estimate for ${profile} routing (no road data). See docs/MAPS.md.`,
    );
    return null;
  }
  return { profile, baseUrl: PUBLIC_OSRM_URLS[profile], isPublicDemo: true };
}

export function osrmTableAxis(endpoint: OsrmEndpoint): number {
  return endpoint.isPublicDemo ? OSRM_TABLE_AXIS_PUBLIC : OSRM_TABLE_AXIS_SELF_HOSTED;
}

/** Identifies the app to OSM services (their policies require a real User-Agent). */
export function geoUserAgent(): string {
  const contact = (process.env.GEO_CONTACT_EMAIL || process.env.TERMS_CONTACT_EMAIL || "").trim();
  return contact ? `CampusFleet/1.0 (${contact})` : "CampusFleet/1.0 (+https://campusfleet.vercel.app)";
}

export function osrmHeaders(endpoint: OsrmEndpoint): Record<string, string> {
  const headers: Record<string, string> = { "User-Agent": geoUserAgent(), Accept: "application/json" };
  const secret = process.env.OSRM_SHARED_SECRET;
  // Never send the secret to a third-party server.
  if (secret && !endpoint.isPublicDemo) headers["X-OSRM-Secret"] = secret;
  return headers;
}

function pathProfile(profile: OsrmProfile): string {
  // osrm-routed ignores this segment (one profile per process); kept readable.
  return profile === "car" ? "driving" : "foot";
}

function coordList(points: LatLng[]): string {
  return points.map((p) => `${p.longitude.toFixed(6)},${p.latitude.toFixed(6)}`).join(";");
}

async function osrmGet(endpoint: OsrmEndpoint, url: string, timeoutMs: number): Promise<any> {
  if (endpoint.isPublicDemo) {
    // Public demo policy: at most 1 request per second.
    const ok = await waitForGlobalSlot(`osrm-public-${endpoint.profile}`, 1000, 3000);
    if (!ok) throw new Error("OSRM public demo busy (1 req/s)");
  }
  const res = await fetch(url, { headers: osrmHeaders(endpoint), signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`OSRM ${res.status}`);
  const data = await res.json();
  if (data?.code !== "Ok") throw new Error(`OSRM ${data?.code || "error"}`);
  return data;
}

export interface OsrmRoute {
  distanceMeters: number;
  durationSeconds: number;
  legs: { distanceMeters: number; durationSeconds: number }[];
  /** Encoded polyline (precision 5) when geometry = "polyline". */
  polyline?: string;
  /** [lat, lng] pairs when geometry = "geojson". */
  coordinates?: [number, number][];
}

export async function osrmRoute(
  endpoint: OsrmEndpoint,
  points: LatLng[],
  geometry: "none" | "polyline" | "geojson" = "none",
): Promise<OsrmRoute> {
  const overview = geometry === "none" ? "false" : "full";
  const geom = geometry === "geojson" ? "&geometries=geojson" : "";
  const url = `${endpoint.baseUrl}/route/v1/${pathProfile(endpoint.profile)}/${coordList(points)}?overview=${overview}${geom}&steps=false`;
  const data = await osrmGet(endpoint, url, 10_000);
  const route = data.routes?.[0];
  if (!route) throw new Error("OSRM no route");
  const out: OsrmRoute = {
    distanceMeters: Number(route.distance) || 0,
    durationSeconds: Number(route.duration) || 0,
    legs: (route.legs || []).map((l: any) => ({
      distanceMeters: Number(l.distance) || 0,
      durationSeconds: Number(l.duration) || 0,
    })),
  };
  if (geometry === "polyline" && typeof route.geometry === "string") out.polyline = route.geometry;
  if (geometry === "geojson" && Array.isArray(route.geometry?.coordinates)) {
    out.coordinates = route.geometry.coordinates.map(
      ([lng, lat]: [number, number]) => [Number(lat.toFixed(6)), Number(lng.toFixed(6))] as [number, number],
    );
  }
  return out;
}

export interface OsrmTable {
  /** meters [origin][destination] */
  distances: number[][];
  /** seconds [origin][destination] */
  durations: number[][];
}

/**
 * Many-to-many table, tiled into <= axis x axis requests (100 self-hosted, 25 public).
 * Throws when any pair is unreachable (OSRM returns null) so callers never store a fake 0.
 */
export async function osrmTable(endpoint: OsrmEndpoint, origins: LatLng[], destinations: LatLng[]): Promise<OsrmTable> {
  const axis = osrmTableAxis(endpoint);
  const distances = origins.map(() => destinations.map(() => 0));
  const durations = origins.map(() => destinations.map(() => 0));

  for (let oi = 0; oi < origins.length; oi += axis) {
    const oChunk = origins.slice(oi, oi + axis);
    for (let di = 0; di < destinations.length; di += axis) {
      const dChunk = destinations.slice(di, di + axis);
      const sources = oChunk.map((_, i) => i).join(";");
      const dests = dChunk.map((_, i) => i + oChunk.length).join(";");
      const url = `${endpoint.baseUrl}/table/v1/${pathProfile(endpoint.profile)}/${coordList([...oChunk, ...dChunk])}?sources=${sources}&destinations=${dests}&annotations=distance,duration`;
      const data = await osrmGet(endpoint, url, 20_000);
      for (let r = 0; r < oChunk.length; r++) {
        for (let c = 0; c < dChunk.length; c++) {
          const d = data.distances?.[r]?.[c];
          const t = data.durations?.[r]?.[c];
          if (typeof d !== "number" || typeof t !== "number") throw new Error("OSRM table has unreachable pairs");
          distances[oi + r][di + c] = d;
          durations[oi + r][di + c] = t;
        }
      }
    }
  }
  return { distances, durations };
}

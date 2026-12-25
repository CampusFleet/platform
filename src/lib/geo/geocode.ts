/**
 * Geocoding chain: Photon (komoot) → Nominatim (OSM). Google only with GEOCODE_PROVIDER=google.
 * Redis-cached 30 days on the normalised query (misses 1 day). See docs/MAPS.md for the usage policies:
 *  - photon.komoot.io: fair use, heavy use is throttled, no availability guarantee.
 *  - nominatim.openstreetmap.org: max 1 req/s for the whole app, identifying User-Agent, cache results,
 *    no autocomplete. The address box searches as you type, so Nominatim is only asked when Photon
 *    fails or finds nothing, behind a global 1 req/s slot; fuzzy relaxation queries use Photon only.
 * PHOTON_URL / NOMINATIM_URL switch to another (self-hosted) server without a code change; "off" disables one.
 */

import { createHash } from "crypto";
import { cacheGet, cacheSet } from "@/lib/redis";
import { waitForGlobalSlot } from "@/lib/geo/rate-limit";
import { geoUserAgent } from "@/lib/geo/osrm";

export type GeocodeProvider = "google" | "photon" | "nominatim";

export interface GeocodeItem {
  formattedAddress: string;
  mainText: string;
  secondaryText: string;
  latitude: number;
  longitude: number;
  provider?: string;
}

export interface ReverseGeocodeResult {
  address: string;
  displayName?: string;
  provider: string;
  details?: Record<string, unknown>;
}

export const GEOCODE_TTL_SECONDS = 30 * 24 * 60 * 60;
export const GEOCODE_MISS_TTL_SECONDS = 24 * 60 * 60;

/** Default bias: Uttarakhand (minLon,minLat,maxLon,maxLat). Override with GEOCODE_VIEWBOX. */
const DEFAULT_VIEWBOX: [number, number, number, number] = [77.5, 28.7, 81.1, 31.5];

export function geocodeViewbox(): [number, number, number, number] {
  const parts = (process.env.GEOCODE_VIEWBOX || "").split(",").map((p) => Number(p.trim()));
  if (parts.length === 4 && parts.every(Number.isFinite) && parts[0] < parts[2] && parts[1] < parts[3]) {
    return parts as [number, number, number, number];
  }
  return DEFAULT_VIEWBOX;
}

/** ISO country filter (default "in"). */
function geocodeCountry(): string {
  return (process.env.GEOCODE_COUNTRY || "in").trim().toLowerCase();
}

function photonBase(): string | null {
  const v = (process.env.PHOTON_URL || "https://photon.komoot.io").trim().replace(/\/+$/, "");
  return v.toLowerCase() === "off" ? null : v;
}

function nominatimBase(): string | null {
  const v = (process.env.NOMINATIM_URL || "https://nominatim.openstreetmap.org").trim().replace(/\/+$/, "");
  return v.toLowerCase() === "off" ? null : v;
}

function isPublicNominatim(base: string): boolean {
  return base.includes("nominatim.openstreetmap.org");
}

export function geocodeProviderChain(): GeocodeProvider[] {
  const chain: GeocodeProvider[] = [];
  if (process.env.GEOCODE_PROVIDER?.trim().toLowerCase() === "google" && googleKey()) chain.push("google");
  if (photonBase()) chain.push("photon");
  if (nominatimBase()) chain.push("nominatim");
  return chain;
}

function googleKey(): string {
  return process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";
}

/** Lower-case, NFKC, single spaces, no surrounding punctuation, max 200 chars. */
export function normaliseGeocodeQuery(q: string): string {
  return q
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\u00a0]+/g, " ")
    .replace(/^[\s,.;:!?-]+|[\s,.;:!?-]+$/g, "")
    .slice(0, 200);
}

function hashKey(prefix: string, parts: string[]): string {
  return `${prefix}:${createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 32)}`;
}

export function geocodeCacheKey(normalised: string, limit: number, providers: GeocodeProvider[]): string {
  return hashKey("geo:gc:v1", [providers.join(">"), geocodeViewbox().join(","), geocodeCountry(), String(limit), normalised]);
}

export function reverseGeocodeCacheKey(lat: number, lng: number, providers: GeocodeProvider[]): string {
  return `geo:rgc:v1:${providers.join(">")}:${lat.toFixed(4)},${lng.toFixed(4)}`;
}

function split(display: string): { mainText: string; secondaryText: string } {
  const parts = display.split(",").map((p) => p.trim()).filter(Boolean);
  return { mainText: parts[0] || "Selected location", secondaryText: parts.slice(1, 4).join(", ") };
}

function dedupe(parts: unknown[]): string[] {
  const out: string[] = [];
  for (const p of parts) {
    if (typeof p === "string" && p.trim() && !out.includes(p.trim())) out.push(p.trim());
  }
  return out;
}

function photonLabel(props: any): string {
  const street = props.housenumber && props.street ? `${props.housenumber} ${props.street}` : props.street;
  return dedupe([props.name, street, props.locality, props.district, props.city || props.county, props.state, props.postcode]).join(", ");
}

// ─── Providers ───────────────────────────────────────────────────────────────

async function photonSearch(query: string, limit: number): Promise<GeocodeItem[]> {
  const base = photonBase();
  if (!base) return [];
  const [minLon, minLat, maxLon, maxLat] = geocodeViewbox();
  const params = new URLSearchParams({
    q: query,
    limit: String(Math.min(limit * 2, 15)),
    lang: "en",
    lat: ((minLat + maxLat) / 2).toFixed(4),
    lon: ((minLon + maxLon) / 2).toFixed(4),
  });
  const res = await fetch(`${base}/api/?${params}`, {
    headers: { "User-Agent": geoUserAgent(), Accept: "application/json" },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) throw new Error(`Photon ${res.status}`);
  const data = await res.json();
  const country = geocodeCountry();
  const items: GeocodeItem[] = [];
  for (const f of data?.features || []) {
    const props = f?.properties || {};
    const [lng, lat] = f?.geometry?.coordinates || [];
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (country && props.countrycode && String(props.countrycode).toLowerCase() !== country) continue;
    const formattedAddress = photonLabel(props);
    if (!formattedAddress) continue;
    items.push({ formattedAddress, ...split(formattedAddress), latitude: lat, longitude: lng, provider: "photon" });
    if (items.length >= limit) break;
  }
  return items;
}

/** One request per second across all instances (public server policy); skipped when no slot is free in ~1.5 s. */
async function nominatimFetch(path: string): Promise<any | null> {
  const base = nominatimBase();
  if (!base) return null;
  if (isPublicNominatim(base) && !(await waitForGlobalSlot("nominatim", 1000, 1500))) {
    throw new Error("Nominatim busy (1 req/s)");
  }
  const res = await fetch(`${base}${path}`, {
    headers: { "User-Agent": geoUserAgent(), "Accept-Language": "en", Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  return res.json();
}

async function nominatimSearch(query: string, limit: number): Promise<GeocodeItem[]> {
  const params = new URLSearchParams({
    format: "jsonv2",
    q: query,
    limit: String(limit),
    addressdetails: "1",
    viewbox: geocodeViewbox().join(","),
    bounded: "0",
  });
  const country = geocodeCountry();
  if (country) params.set("countrycodes", country);
  const data = await nominatimFetch(`/search?${params}`);
  if (!Array.isArray(data)) return [];
  return data
    .map((item: any) => {
      const formattedAddress = String(item.display_name || "");
      return {
        formattedAddress,
        ...split(formattedAddress),
        latitude: parseFloat(item.lat),
        longitude: parseFloat(item.lon),
        provider: "osm_nominatim",
      };
    })
    .filter((i) => i.formattedAddress && Number.isFinite(i.latitude) && Number.isFinite(i.longitude));
}

async function googleSearch(query: string, limit: number): Promise<GeocodeItem[]> {
  const res = await fetch(
    `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(query)}&region=${geocodeCountry()}&key=${googleKey()}`,
    { signal: AbortSignal.timeout(4500) },
  );
  if (!res.ok) throw new Error(`Google geocode ${res.status}`);
  const data = await res.json();
  if (data.status !== "OK" || !Array.isArray(data.results)) return [];
  return data.results.slice(0, limit).map((item: any) => {
    const formattedAddress = item.formatted_address || "";
    return {
      formattedAddress,
      ...split(formattedAddress),
      latitude: item.geometry.location.lat,
      longitude: item.geometry.location.lng,
      provider: "google",
    };
  });
}

const searchers: Record<GeocodeProvider, (q: string, limit: number) => Promise<GeocodeItem[]>> = {
  google: googleSearch,
  photon: photonSearch,
  nominatim: nominatimSearch,
};

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Forward geocode through the chain; the first provider with results wins.
 * `photonOnly` is for extra fuzzy queries (keeps Nominatim traffic minimal).
 */
export async function forwardGeocode(query: string, limit = 5, opts: { photonOnly?: boolean } = {}): Promise<GeocodeItem[]> {
  const normalised = normaliseGeocodeQuery(query);
  if (normalised.length < 2) return [];
  let chain = geocodeProviderChain();
  if (opts.photonOnly) chain = chain.filter((p) => p === "photon");
  if (chain.length === 0) return [];

  const key = geocodeCacheKey(normalised, limit, chain);
  const cached = await cacheGet<{ items: GeocodeItem[] }>(key);
  if (cached && Array.isArray(cached.items)) return cached.items;

  let anyAnswered = false;
  for (const provider of chain) {
    try {
      const items = await searchers[provider](normalised, limit);
      anyAnswered = true;
      if (items.length > 0) {
        await cacheSet(key, { items }, GEOCODE_TTL_SECONDS);
        return items;
      }
    } catch (err) {
      console.warn(`[geocode] ${provider} failed:`, (err as Error)?.message || err);
    }
  }
  // Remember a real "no match" for a day (repeat queries must not hit the services); errors are not cached.
  if (anyAnswered) await cacheSet(key, { items: [] }, GEOCODE_MISS_TTL_SECONDS);
  return [];
}

async function photonReverse(lat: number, lng: number): Promise<ReverseGeocodeResult | null> {
  const base = photonBase();
  if (!base) return null;
  const res = await fetch(`${base}/reverse?lat=${lat}&lon=${lng}&lang=en`, {
    headers: { "User-Agent": geoUserAgent(), Accept: "application/json" },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) throw new Error(`Photon ${res.status}`);
  const data = await res.json();
  const props = data?.features?.[0]?.properties;
  if (!props) return null;
  const address = photonLabel(props);
  return address ? { address, displayName: address, provider: "photon", details: props } : null;
}

async function nominatimReverse(lat: number, lng: number): Promise<ReverseGeocodeResult | null> {
  const data = await nominatimFetch(`/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`);
  if (!data?.display_name) return null;
  const addr = data.address || {};
  const parts = dedupe([
    addr.road || addr.pedestrian || addr.suburb || addr.neighbourhood,
    addr.residential || addr.city_district || addr.suburb,
    addr.city || addr.town || addr.village || addr.county,
    addr.state,
    addr.postcode,
  ]);
  return {
    address: parts.length > 0 ? parts.join(", ") : data.display_name,
    displayName: data.display_name,
    provider: "openstreetmap-nominatim",
    details: addr,
  };
}

async function googleReverse(lat: number, lng: number): Promise<ReverseGeocodeResult | null> {
  const res = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${googleKey()}`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Google reverse ${res.status}`);
  const data = await res.json();
  const top = data.status === "OK" ? data.results?.[0] : null;
  return top?.formatted_address ? { address: top.formatted_address, provider: "google", details: top } : null;
}

const reversers: Record<GeocodeProvider, (lat: number, lng: number) => Promise<ReverseGeocodeResult | null>> = {
  google: googleReverse,
  photon: photonReverse,
  nominatim: nominatimReverse,
};

/** Reverse geocode at ~11 m precision (4 decimals) through the chain; cached 30 days. Null when nobody answered. */
export async function reverseGeocode(latitude: number, longitude: number): Promise<ReverseGeocodeResult | null> {
  const lat = Math.round(latitude * 1e4) / 1e4;
  const lng = Math.round(longitude * 1e4) / 1e4;
  const chain = geocodeProviderChain();
  if (chain.length === 0) return null;
  const key = reverseGeocodeCacheKey(lat, lng, chain);
  const cached = await cacheGet<ReverseGeocodeResult>(key);
  if (cached?.address) return cached;

  for (const provider of chain) {
    try {
      const result = await reversers[provider](lat, lng);
      if (result) {
        await cacheSet(key, result, GEOCODE_TTL_SECONDS);
        return result;
      }
    } catch (err) {
      console.warn(`[reverse-geocode] ${provider} failed:`, (err as Error)?.message || err);
    }
  }
  return null;
}

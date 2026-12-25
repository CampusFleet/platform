import crypto from "node:crypto";
import { cacheGet, cacheSet } from "@/lib/redis";
import { getProviderInfo, getRoute } from "@/lib/road-distance";

/**
 * Minutes from the first stop to each stop of a route, for routes whose stop offsets are not set.
 * One routing call per route and stop list (OSRM by default, Google Routes API only when ROUTING_PROVIDER=google,
 * straight-line × 1.35 at 30 km/h without road data), cached in Redis for 7 days (estimates 1 h). The key includes the stop ids and positions,
 * so editing the route recomputes automatically. Every student on every shift of that route reuses it.
 */
export const DWELL_MIN = 1; // time spent at each stop
const TTL_S = 7 * 24 * 3600;
const ESTIMATE_TTL_S = 3600;

export interface StopEta {
  offsets: number[]; // per stop, same order as input; first = 0
  source: string;
}

export function etaKey(routeId: string, stops: { id: string; latitude: number; longitude: number }[]) {
  const sig = stops.map((s) => `${s.id}:${s.latitude.toFixed(5)},${s.longitude.toFixed(5)}`).join("|");
  return `eta:route:${routeId}:${crypto.createHash("sha1").update(sig).digest("hex").slice(0, 16)}`;
}

/** Cumulative offsets from leg durations (pure). */
export function offsetsFromLegs(legMinutes: number[]): number[] {
  const out = [0];
  for (let i = 0; i < legMinutes.length; i++) out.push(Math.round(out[i] + Math.max(0, legMinutes[i]) + DWELL_MIN));
  return out;
}

export async function estimatedStopOffsets(routeId: string, stops: { id: string; latitude: number; longitude: number }[]): Promise<StopEta | null> {
  if (stops.length < 2) return null;
  const key = etaKey(routeId, stops);
  const hit = await cacheGet<StopEta>(key);
  if (hit?.offsets?.length === stops.length) return hit;
  try {
    const r = await getRoute(stops.map((s) => ({ latitude: s.latitude, longitude: s.longitude })));
    if (!r.legDurationsMins?.length || r.legDurationsMins.length !== stops.length - 1) return null;
    const value: StopEta = { offsets: offsetsFromLegs(r.legDurationsMins), source: r.sourceProvenance || getProviderInfo().provider };
    // Estimates (no road data, or a provider outage) are kept 1 h so real road data replaces them soon.
    await cacheSet(key, value, r.isRoadData && !r.isDegradedFallback ? TTL_S : ESTIMATE_TTL_S, false);
    return value;
  } catch {
    return null;
  }
}

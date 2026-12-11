import { cacheGet } from "@/lib/redis";
/**
 * Bus position reads (server-only). `telematics:bus:<id>` is the live fix (120 s); `telematics:last:<id>`
 * is the same fix kept 7 days (written by recordBusLocation), so maps can show where an offline bus was last.
 */
export const LAST_LOCATION_TTL_S = 7 * 24 * 3600;
export const lastLocationKey = (busId: string | number) => `telematics:last:${String(busId).trim()}`;

export interface BusFix {
  latitude: number;
  longitude: number;
  speedKmh: number;
  headingDeg: number;
  ageSeconds: number;
  timestamp: string | null;
}

export async function readBusFix(busId: string | number): Promise<BusFix | null> {
  const live = await cacheGet<any>(`telematics:bus:${busId}`).catch(() => null);
  const loc = live && Number.isFinite(Number(live.latitude)) ? live : await cacheGet<any>(lastLocationKey(busId)).catch(() => null);
  if (!loc || !Number.isFinite(Number(loc.latitude)) || !Number.isFinite(Number(loc.longitude))) return null;
  const tsRaw = loc.timestamp || loc.lastPingAt || null;
  const ts = tsRaw ? new Date(tsRaw).getTime() : 0;
  return {
    latitude: Number(loc.latitude),
    longitude: Number(loc.longitude),
    speedKmh: Number(loc.speedKmh ?? loc.speed) || 0,
    headingDeg: Number(loc.headingDeg ?? loc.heading) || 0,
    ageSeconds: ts ? Math.max(0, Math.round((Date.now() - ts) / 1000)) : 999_999,
    timestamp: tsRaw ? String(tsRaw) : null,
  };
}

import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheGet } from "@/lib/redis";

/**
 * The bus's latest known position (server-only). Redis `telematics:bus:<busId>` (written by every live
 * source, 120 s TTL) first, else the recorder's last fix in `mdvr_device_config.last_*`.
 * Used by roll call (IN_BUS location check) and GPS check-in.
 */

/** GPS check-in refuses a bus fix older than this (seconds). */
export const BUS_FIX_MAX_AGE_SEC = 120;

export interface BusPosition {
  latitude: number;
  longitude: number;
  /** Seconds since the fix; null when the source has no time for it. */
  ageSec: number | null;
  /** ISO time of the fix, or null. */
  at: string | null;
  source: "redis" | "recorder";
}

const db = supabaseAdmin as any;

function toIso(v: unknown): string | null {
  if (v == null || v === "") return null;
  const d = typeof v === "number" ? new Date(v) : new Date(String(v));
  return Number.isFinite(d.getTime()) ? (typeof v === "string" ? v : d.toISOString()) : null;
}

function ageOf(at: string | null, nowMs: number): number | null {
  if (!at) return null;
  const t = new Date(at).getTime();
  return Number.isFinite(t) ? Math.round((nowMs - t) / 1000) : null;
}

export async function busPositionNow(busId: number | string | null | undefined, nowMs: number = Date.now()): Promise<BusPosition | null> {
  if (busId == null || busId === "") return null;
  const loc = await cacheGet<any>(`telematics:bus:${busId}`).catch(() => null);
  if (loc && loc.latitude != null && loc.longitude != null && Number.isFinite(Number(loc.latitude)) && Number.isFinite(Number(loc.longitude))) {
    const at = toIso(loc.timestamp);
    return { latitude: Number(loc.latitude), longitude: Number(loc.longitude), at, ageSec: ageOf(at, nowMs), source: "redis" };
  }
  const { data } = await db.from("mdvr_device_config").select("last_latitude, last_longitude, last_gps_at").eq("bus_id", busId).maybeSingle();
  if (data?.last_latitude != null && data?.last_longitude != null) {
    const at = toIso(data.last_gps_at);
    return { latitude: Number(data.last_latitude), longitude: Number(data.last_longitude), at, ageSec: ageOf(at, nowMs), source: "recorder" };
  }
  return null;
}

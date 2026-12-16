import { db } from "@/lib/supabaseClient";
import { cacheDel, cacheGet, cacheSet } from "@/lib/redis";

/**
 * Shared live trip status cache (non-personal data only: never trip_code, crew, or rider data).
 * Key: `trip:live:{tripId}`, TTL 8 s (+ jitter via cacheSet); missing rows negative-cached 15 s.
 * Also coalesces concurrent misses per tripId within one Node process to blunt thundering herds.
 * Fail-open: Redis errors fall back directly to Postgres.
 */
export interface TripLiveSnapshot {
  status: string | null;
  current_stop_index: number | null;
  delay_minutes: number | null;
}

type CachedEntry = { found: true; data: TripLiveSnapshot } | { found: false };

export const TRIP_LIVE_TTL_S = 8;
const TRIP_LIVE_MISSING_TTL_S = 15;
const keyOf = (tripId: string) => `trip:live:${tripId}`;

const inflight = new Map<string, Promise<TripLiveSnapshot | null>>();

export async function getTripLiveSnapshot(tripId: string): Promise<TripLiveSnapshot | null> {
  const key = keyOf(tripId);
  const cached = await cacheGet<CachedEntry>(key).catch(() => null);
  if (cached && typeof cached === "object" && "found" in cached) {
    return cached.found ? cached.data : null;
  }

  const running = inflight.get(tripId);
  if (running) return running;

  const task = (async (): Promise<TripLiveSnapshot | null> => {
    const { data, error } = await db
      .from("trips")
      .select("status, current_stop_index, delay_minutes")
      .eq("id", tripId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) {
      await cacheSet<CachedEntry>(key, { found: false }, TRIP_LIVE_MISSING_TTL_S).catch(() => false);
      return null;
    }
    const snap: TripLiveSnapshot = {
      status: data.status ?? null,
      current_stop_index: data.current_stop_index ?? null,
      delay_minutes: data.delay_minutes ?? null,
    };
    await cacheSet<CachedEntry>(key, { found: true, data: snap }, TRIP_LIVE_TTL_S).catch(() => false);
    return snap;
  })().finally(() => {
    inflight.delete(tripId);
  });

  inflight.set(tripId, task);
  return task;
}

/** Best-effort invalidation after a trip write so riders see START / STOP / END / CANCEL right away. */
export async function invalidateTripLive(tripId: string | null | undefined): Promise<void> {
  if (!tripId) return;
  await cacheDel(keyOf(tripId)).catch(() => false);
}


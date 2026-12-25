import { redis } from "@/lib/redis";

/**
 * Fixed-window per-user limit in Redis (`<bucket>:<userId>`). Fails open when Redis is missing or errors,
 * like the other geo limits.
 */
export async function allowPerUser(bucket: string, userId: string, max: number, windowSeconds = 60): Promise<boolean> {
  if (!redis) return true;
  try {
    const key = `${bucket}:${userId}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, windowSeconds);
    return count <= max;
  } catch {
    return true;
  }
}

const localNextFree = new Map<string, number>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Global "one call per interval" gate for third-party services with a requests-per-second policy
 * (Nominatim, the public OSRM demo). Uses Redis `SET NX PX` so every server instance shares one slot;
 * without Redis it falls back to a per-instance gate. Waits at most `maxWaitMs`; returns false when no
 * slot was free in time (the caller then skips that service instead of queuing).
 */
export async function waitForGlobalSlot(name: string, intervalMs: number, maxWaitMs: number): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  const key = `geo:slot:${name}`;
  for (;;) {
    if (redis) {
      try {
        const ok = await redis.set(key, 1, { nx: true, px: intervalMs });
        if (ok) return true;
      } catch {
        return true;
      }
    } else {
      const now = Date.now();
      const next = localNextFree.get(name) ?? 0;
      if (now >= next) {
        localNextFree.set(name, now + intervalMs);
        return true;
      }
    }
    if (Date.now() + 250 > deadline) return false;
    await sleep(250);
  }
}

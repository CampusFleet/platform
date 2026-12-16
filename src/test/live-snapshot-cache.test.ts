import { describe, it, expect, vi, beforeEach } from "vitest";

const mem = new Map<string, any>();
const cacheGet = vi.fn(async (k: string) => mem.get(k) ?? null);
const cacheSet = vi.fn(async (k: string, v: any, _ttl?: number) => {
  mem.set(k, v);
  return true;
});
const cacheDel = vi.fn(async (k: string) => {
  mem.delete(k);
  return true;
});

vi.mock("@/lib/redis", () => ({
  cacheGet: (k: string) => cacheGet(k),
  cacheSet: (k: string, v: any, ttl?: number) => cacheSet(k, v, ttl),
  cacheDel: (k: string) => cacheDel(k),
}));

let dbCalls = 0;
let tripRow: any = null;
vi.mock("@/lib/supabaseClient", () => ({
  db: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            dbCalls++;
            await new Promise((r) => setTimeout(r, 10));
            return { data: tripRow, error: null };
          },
        }),
      }),
    }),
  },
}));

describe("getTripLiveSnapshot", () => {
  beforeEach(() => {
    mem.clear();
    dbCalls = 0;
    tripRow = { status: "IN_PROGRESS", current_stop_index: 3, delay_minutes: 5 };
    vi.clearAllMocks();
  });

  it("caches non-personal trip status across calls and invalidates on write", async () => {
    const { getTripLiveSnapshot, invalidateTripLive, TRIP_LIVE_TTL_S } = await import("@/lib/trips/live-snapshot");
    const a = await getTripLiveSnapshot("trip-1");
    const b = await getTripLiveSnapshot("trip-1");
    expect(a).toEqual({ status: "IN_PROGRESS", current_stop_index: 3, delay_minutes: 5 });
    expect(b).toEqual(a);
    expect(dbCalls).toBe(1);
    expect(cacheSet).toHaveBeenCalledWith("trip:live:trip-1", { found: true, data: a }, TRIP_LIVE_TTL_S);

    await invalidateTripLive("trip-1");
    tripRow = { status: "COMPLETED", current_stop_index: 7, delay_minutes: 0 };
    const c = await getTripLiveSnapshot("trip-1");
    expect(c).toEqual({ status: "COMPLETED", current_stop_index: 7, delay_minutes: 0 });
    expect(dbCalls).toBe(2);
  });

  it("coalesces concurrent cache misses for the same tripId (singleflight)", async () => {
    const { getTripLiveSnapshot } = await import("@/lib/trips/live-snapshot");
    const results = await Promise.all([
      getTripLiveSnapshot("trip-herd"),
      getTripLiveSnapshot("trip-herd"),
      getTripLiveSnapshot("trip-herd"),
      getTripLiveSnapshot("trip-herd"),
    ]);
    expect(dbCalls).toBe(1);
    for (const r of results) expect(r?.status).toBe("IN_PROGRESS");
  });

  it("negative-caches missing trips so invalid ids do not hammer Postgres", async () => {
    tripRow = null;
    const { getTripLiveSnapshot } = await import("@/lib/trips/live-snapshot");
    expect(await getTripLiveSnapshot("trip-missing")).toBeNull();
    expect(await getTripLiveSnapshot("trip-missing")).toBeNull();
    expect(dbCalls).toBe(1);
  });

  it("fails open to Postgres when Redis throws", async () => {
    cacheGet.mockRejectedValueOnce(new Error("redis down"));
    cacheSet.mockRejectedValueOnce(new Error("redis down"));
    const { getTripLiveSnapshot } = await import("@/lib/trips/live-snapshot");
    const res = await getTripLiveSnapshot("trip-fallback");
    expect(res?.status).toBe("IN_PROGRESS");
    expect(dbCalls).toBe(1);
  });
});

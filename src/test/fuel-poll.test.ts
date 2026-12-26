import { beforeEach, describe, expect, it, vi } from "vitest";
/** recordFuel: write-on-change with the Redis state, idempotent events and the drop notification. */
const { cache, inserts, notify, seq } = vi.hoisted(() => ({
  cache: new Map<string, any>(),
  inserts: [] as { table: string; row: any }[],
  notify: vi.fn(async (..._args: any[]) => ({ inserted: 1 })),
  seq: { n: 1 },
}));
vi.mock("@/lib/redis", () => ({
  cacheGet: vi.fn(async (k: string) => cache.get(k) ?? null),
  cacheSet: vi.fn(async (k: string, v: any) => void cache.set(k, JSON.parse(JSON.stringify(v)))),
}));
vi.mock("@/lib/notifications/notify", () => ({ notifyUsers: notify }));
vi.mock("@/lib/supabaseClient", () => {
  const events: any[] = [];
  const chain = (table: string) => {
    const filters: [string, string, any][] = [];
    const api: any = {
      select: () => api,
      eq: (c: string, v: any) => (filters.push(["eq", c, v]), api),
      in: () => api,
      gte: (c: string, v: any) => (filters.push(["gte", c, v]), api),
      lte: (c: string, v: any) => (filters.push(["lte", c, v]), api),
      order: () => api,
      limit: () => api,
      maybeSingle: async () => {
        if (table === "fuel_events") {
          const hit = events.find((e) => filters.every(([op, c, v]) => (op === "eq" ? e[c] === v : op === "gte" ? e[c] >= v : e[c] <= v)));
          return { data: hit ?? null };
        }
        if (table === "buses") return { data: { campus_id: "A" } };
        return { data: null };
      },
      insert: async (row: any) => (inserts.push({ table, row }), { error: null }),
      update: (patch: any) => ({ eq: async (_c: string, id: string) => (Object.assign(events.find((e) => e.id === id) ?? {}, patch), { error: null }) }),
      upsert: (row: any) => ({
        select: async () => {
          if (events.some((e) => e.bus_id === row.bus_id && e.kind === row.kind && e.at === row.at)) return { data: [], error: null };
          const e = { ...row, id: `ev${seq.n++}` };
          events.push(e);
          inserts.push({ table, row: e });
          return { data: [{ id: e.id }], error: null };
        },
      }),
      then: (res: any) => res({ data: table === "users" ? [{ id: "ta1", role: "transport_admin" }, { id: "tm1", role: "transport_manager" }] : [], error: null }),
    };
    return api;
  };
  return { supabaseAdmin: { from: chain } };
});
import { recordFuel } from "@/lib/fuel/poll";

const bus = { busId: 4, busNumber: 4 };
const T0 = Date.parse("2027-01-10T20:00:00Z");
const status = (fuelLitres: number | null, extra: Record<string, unknown> = {}) => ({ online: true, fuelLitres, odometerKm: 5000, engineOn: false, speedKmh: 0, latitude: 29.2, longitude: 79.5, ...extra });
const at = (min: number) => new Date(T0 + min * 60_000);

beforeEach(() => {
  cache.clear();
  inserts.length = 0;
  notify.mockClear();
});

describe("recordFuel", () => {
  it("stores the first reading, skips an unchanged one, keeps the state in Redis", async () => {
    expect((await recordFuel(bus, status(80), [], at(0))).stored).toBe(true);
    expect(cache.get("fuel:state:4").stored).toMatchObject({ fuelL: 80, odometerKm: 5000, engineOn: false });
    expect((await recordFuel(bus, status(80.2), [], at(1))).stored).toBe(false);
    expect((await recordFuel(bus, status(79.4), [], at(2))).stored).toBe(true);
    expect(inserts.filter((i) => i.table === "bus_fuel_readings")).toHaveLength(2);
  });
  it("offline recorders and buses without any value write nothing", async () => {
    expect(await recordFuel(bus, status(80, { online: false }), [], at(0))).toEqual({ stored: false, events: 0 });
    expect(await recordFuel(bus, status(null, { odometerKm: null, engineOn: null }), [], at(0))).toEqual({ stored: false, events: 0 });
    expect(inserts).toHaveLength(0);
  });
  it("a theft drop is saved once and tells the campus's transport admins and transport managers", async () => {
    await recordFuel({ busId: 5, busNumber: 5 }, status(90), [], at(100));
    const r1 = await recordFuel({ busId: 5, busNumber: 5 }, status(70), [], at(103));
    const r2 = await recordFuel({ busId: 5, busNumber: 5 }, status(70), [], at(104));
    expect(r1.events).toBe(1);
    expect(r2.events).toBe(0);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith(["ta1"], expect.objectContaining({ type: "FUEL_DROP", url: expect.stringMatching(/^\/transport-admin\/fuel\?tab=events&event=ev\d+$/), push: expect.objectContaining({ tag: "fuel-drop-5" }) }));
    expect(notify).toHaveBeenCalledWith(["tm1"], expect.objectContaining({ type: "FUEL_DROP", url: expect.stringMatching(/^\/transport-manager\/fuel\?event=ev\d+$/), message: expect.not.stringContaining("mark the event reviewed") }));
  });
});

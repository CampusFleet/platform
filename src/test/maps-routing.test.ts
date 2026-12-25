import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// In-memory Redis stand-in: cache values + TTLs, INCR counters, SET NX PX slots.
const mem = vi.hoisted(() => {
  const store = new Map<string, any>();
  const ttls = new Map<string, number | undefined>();
  const slots = new Map<string, number>();
  return { store, ttls, slots };
});

vi.mock("@/lib/redis", () => ({
  redis: {
    incr: async (k: string) => {
      const n = (mem.store.get(k) ?? 0) + 1;
      mem.store.set(k, n);
      return n;
    },
    expire: async () => 1,
    set: async (k: string, _v: unknown, o?: { nx?: boolean; px?: number }) => {
      const until = mem.slots.get(k) ?? 0;
      if (o?.nx && until > Date.now()) return null;
      mem.slots.set(k, Date.now() + (o?.px ?? 0));
      return "OK";
    },
  },
  cacheGet: async (k: string) => (mem.store.has(k) ? JSON.parse(JSON.stringify(mem.store.get(k))) : null),
  cacheSet: async (k: string, v: unknown, ttl?: number) => {
    mem.store.set(k, JSON.parse(JSON.stringify(v)));
    mem.ttls.set(k, ttl);
    return true;
  },
}));

// The public-demo 1 req/s gate would make tests wait; its logic is covered by the geocode tests.
vi.mock("@/lib/geo/rate-limit", async (orig) => ({
  ...(await orig<typeof import("@/lib/geo/rate-limit")>()),
  waitForGlobalSlot: async () => true,
}));

const session = vi.hoisted(() => ({ value: { userId: "usr_1", role: "student" } as any }));
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn(async () => session.value) }));

import { NextRequest } from "next/server";
import { getDistanceMatrix, getRoute, resolveRoutingProvider, type Coordinate } from "@/lib/road-distance";
import { resolveOsrmEndpoint, osrmHeaders, PUBLIC_OSRM_URLS } from "@/lib/geo/osrm";
import { directionsCacheKey, DIRECTIONS_PATH_TTL_SECONDS, DIRECTIONS_TTL_SECONDS } from "@/lib/geo/directions";
import { GET as directionsGET } from "@/app/api/geo/directions/route";

const ROUTE_ENV = ["ROUTING_PROVIDER", "OSRM_CAR_URL", "OSRM_FOOT_URL", "OSRM_BASE_URL", "OSRM_SHARED_SECRET", "GOOGLE_MAPS_API_KEY", "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY"];

function osrmRouteResponse(coords: [number, number][] = [[79.51, 29.22], [79.52, 29.23]]) {
  return new Response(
    JSON.stringify({
      code: "Ok",
      routes: [{ distance: 1500, duration: 240, geometry: { type: "LineString", coordinates: coords }, legs: [{ distance: 1500, duration: 240 }] }],
    }),
    { status: 200 },
  );
}

beforeEach(() => {
  mem.store.clear();
  mem.ttls.clear();
  mem.slots.clear();
  for (const k of ROUTE_ENV) vi.stubEnv(k, "");
  session.value = { userId: "usr_1", role: "student" };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("routing provider selection", () => {
  it("defaults to osrm (public demo in development), not google even with a key", () => {
    vi.stubEnv("GOOGLE_MAPS_API_KEY", "k");
    expect(resolveRoutingProvider()).toBe("osrm");
    expect(resolveOsrmEndpoint("car")).toMatchObject({ baseUrl: PUBLIC_OSRM_URLS.car, isPublicDemo: true });
    expect(resolveOsrmEndpoint("foot")).toMatchObject({ baseUrl: PUBLIC_OSRM_URLS.foot, isPublicDemo: true });
  });

  it("production without self-hosted URLs uses haversine and warns, with no network call", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(resolveRoutingProvider()).toBe("haversine");
    const r = await getRoute([{ latitude: 29.22, longitude: 79.51 }, { latitude: 29.3, longitude: 79.55 }]);
    expect(r.provider).toBe("haversine");
    expect(r.isDegradedFallback).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warn.mock.calls.some((c) => String(c[0]).includes("OSRM_CAR_URL"))).toBe(true);
  });

  it("production refuses the public demo even when configured explicitly", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("OSRM_BASE_URL", "https://router.project-osrm.org");
    expect(resolveOsrmEndpoint("car")).toBeNull();
    expect(resolveRoutingProvider()).toBe("haversine");
  });

  it("production with OSRM_CAR_URL uses osrm; the shared secret goes only to self-hosted servers", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("OSRM_CAR_URL", "https://osrm.example.org/car/");
    vi.stubEnv("OSRM_SHARED_SECRET", "s3cret");
    const ep = resolveOsrmEndpoint("car")!;
    expect(resolveRoutingProvider()).toBe("osrm");
    expect(ep).toEqual({ profile: "car", baseUrl: "https://osrm.example.org/car", isPublicDemo: false });
    expect(osrmHeaders(ep)["X-OSRM-Secret"]).toBe("s3cret");
    expect(osrmHeaders({ profile: "car", baseUrl: PUBLIC_OSRM_URLS.car, isPublicDemo: true })["X-OSRM-Secret"]).toBeUndefined();
  });

  it("google only when explicitly opted in", () => {
    vi.stubEnv("ROUTING_PROVIDER", "google");
    expect(resolveRoutingProvider()).toBe("google");
    vi.stubEnv("ROUTING_PROVIDER", "haversine");
    expect(resolveRoutingProvider()).toBe("haversine");
  });
});

describe("getRoute / getDistanceMatrix on OSRM", () => {
  const pts = (n: number): Coordinate[] => Array.from({ length: n }, (_, i) => ({ latitude: 29.2 + i * 0.001, longitude: 79.5 + i * 0.001 }));

  function tableMock(calls: { sources: number; destinations: number; url: string }[], nullCell = false) {
    return vi.fn(async (url: string) => {
      const u = new URL(url);
      const s = (u.searchParams.get("sources") || "").split(";").length;
      const d = (u.searchParams.get("destinations") || "").split(";").length;
      calls.push({ sources: s, destinations: d, url });
      const row = (v: number) => Array.from({ length: d }, (_, j) => (nullCell && j === 0 ? null : v));
      return new Response(
        JSON.stringify({ code: "Ok", distances: Array.from({ length: s }, () => row(5000)), durations: Array.from({ length: s }, () => row(600)) }),
        { status: 200 },
      );
    });
  }

  it("tiles self-hosted tables at 100 x 100 and sends the secret header", async () => {
    vi.stubEnv("OSRM_CAR_URL", "https://osrm.example.org/car");
    vi.stubEnv("OSRM_SHARED_SECRET", "s3cret");
    const calls: { sources: number; destinations: number; url: string }[] = [];
    const fetchMock = tableMock(calls);
    vi.stubGlobal("fetch", fetchMock);
    const m = await getDistanceMatrix(pts(150), pts(30));
    expect(calls.map((c) => [c.sources, c.destinations])).toEqual([[100, 30], [50, 30]]);
    expect(calls[0].url.startsWith("https://osrm.example.org/car/table/v1/driving/")).toBe(true);
    expect((fetchMock.mock.calls[0] as any)[1].headers["X-OSRM-Secret"]).toBe("s3cret");
    expect(m.provider).toBe("osrm");
    expect(m.distancesKm[149][29]).toBe(5);
    expect(m.durationsMins[149][29]).toBe(10);
  });

  it("tiles the public demo at 25 x 25", async () => {
    const calls: { sources: number; destinations: number; url: string }[] = [];
    vi.stubGlobal("fetch", tableMock(calls));
    await getDistanceMatrix(pts(30), pts(26));
    expect(calls.map((c) => [c.sources, c.destinations])).toEqual([[25, 25], [25, 1], [5, 25], [5, 1]]);
    expect(calls[0].url.startsWith(PUBLIC_OSRM_URLS.car)).toBe(true);
  });

  it("an unreachable pair makes the matrix a degraded fallback (never a fake 0)", async () => {
    vi.stubEnv("OSRM_CAR_URL", "https://osrm.example.org/car");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", tableMock([], true));
    const m = await getDistanceMatrix(pts(2), pts(2));
    expect(m.isDegradedFallback).toBe(true);
    expect(m.isRoadData).toBe(false);
  });

  it("getRoute is cached in Redis (no in-memory cache): the second call does not fetch", async () => {
    vi.stubEnv("OSRM_CAR_URL", "https://osrm.example.org/car");
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ code: "Ok", routes: [{ distance: 12000, duration: 900, geometry: "abc", legs: [{ distance: 12000, duration: 900 }] }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const w = pts(2);
    const a = await getRoute(w);
    const b = await getRoute(w);
    expect(a.legDistancesKm).toEqual([12]);
    expect(b).toEqual(a);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(Array.from(mem.store.keys()).some((k) => k.startsWith("geo:rd:v1:route:osrm:"))).toBe(true);
  });
});

describe("/api/geo/directions", () => {
  const req = (q: string) => new NextRequest(`http://localhost/api/geo/directions?${q}`);

  it("walk uses the foot profile, drive the car profile; response shape unchanged", async () => {
    vi.stubEnv("OSRM_CAR_URL", "https://osrm.example.org/car");
    vi.stubEnv("OSRM_FOOT_URL", "https://osrm.example.org/foot");
    const fetchMock = vi.fn(async () => osrmRouteResponse());
    vi.stubGlobal("fetch", fetchMock);

    const walk = await (await directionsGET(req("mode=walk&coords=29.22,79.51;29.23,79.52"))).json();
    expect(String((fetchMock.mock.calls[0] as any)[0])).toMatch(/^https:\/\/osrm\.example\.org\/foot\/route\/v1\/foot\//);
    expect(walk).toEqual({
      success: true,
      provider: "osrm",
      mode: "walk",
      coordinates: [[29.22, 79.51], [29.23, 79.52]],
      distanceMeters: 1500,
      durationSeconds: 240,
    });

    const drive = await (await directionsGET(req("coords=29.22,79.51;29.23,79.52"))).json();
    expect(String((fetchMock.mock.calls[1] as any)[0])).toMatch(/^https:\/\/osrm\.example\.org\/car\/route\/v1\/driving\//);
    expect(drive.mode).toBe("drive");
  });

  it("rounds to ~11 m so nearby homes share a cache entry; TTL 30 d (2 points) / 365 d (stop paths)", async () => {
    expect(directionsCacheKey("osrm", "walk", [[29.220001, 79.51], [29.23, 79.52]])).toBe(
      directionsCacheKey("osrm", "walk", [[29.22004, 79.510049], [29.23, 79.52]]),
    );
    expect(directionsCacheKey("osrm", "walk", [[29.22, 79.51], [29.23, 79.52]])).not.toBe(
      directionsCacheKey("osrm", "drive", [[29.22, 79.51], [29.23, 79.52]]),
    );
    expect(directionsCacheKey("osrm", "drive", [[29.22, 79.51], [29.23, 79.52]])).not.toBe(
      directionsCacheKey("google", "drive", [[29.22, 79.51], [29.23, 79.52]]),
    );

    vi.stubEnv("OSRM_FOOT_URL", "https://osrm.example.org/foot");
    vi.stubEnv("OSRM_CAR_URL", "https://osrm.example.org/car");
    const fetchMock = vi.fn(async () => osrmRouteResponse());
    vi.stubGlobal("fetch", fetchMock);
    await directionsGET(req("mode=walk&coords=29.220001,79.51;29.23,79.52"));
    const second = await (await directionsGET(req("mode=walk&coords=29.22004,79.510049;29.23,79.52"))).json();
    expect(second.provider).toBe("osrm_cache");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(Array.from(mem.ttls.values())).toEqual([DIRECTIONS_TTL_SECONDS]);

    await directionsGET(req("coords=29.22,79.51;29.225,79.515;29.23,79.52"));
    expect(Array.from(mem.ttls.values())).toContain(DIRECTIONS_PATH_TTL_SECONDS);
  });

  it("production without a foot URL returns fallback_waypoints without calling anything", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("OSRM_CAR_URL", "https://osrm.example.org/car");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const body = await (await directionsGET(req("mode=walk&coords=29.22,79.51;29.23,79.52"))).json();
    expect(body).toEqual({ success: true, provider: "fallback_waypoints", mode: "walk", coordinates: [[29.22, 79.51], [29.23, 79.52]] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("google is used only with ROUTING_PROVIDER=google", async () => {
    vi.stubEnv("GOOGLE_MAPS_API_KEY", "k");
    vi.stubEnv("OSRM_CAR_URL", "https://osrm.example.org/car");
    const fetchMock = vi.fn(async () => osrmRouteResponse());
    vi.stubGlobal("fetch", fetchMock);
    await directionsGET(req("coords=29.22,79.51;29.23,79.52"));
    expect(String((fetchMock.mock.calls[0] as any)[0])).not.toContain("googleapis");

    vi.stubEnv("ROUTING_PROVIDER", "google");
    fetchMock.mockImplementationOnce(async () =>
      new Response(JSON.stringify({ routes: [{ polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" }, distanceMeters: 10, duration: "5s" }] }), { status: 200 }),
    );
    const g = await (await directionsGET(req("coords=29.32,79.61;29.33,79.62"))).json();
    expect(String((fetchMock.mock.calls[1] as any)[0])).toContain("routes.googleapis.com");
    expect(g.provider).toBe("google");
  });

  it("keeps the session and the 90/min rate limit", async () => {
    session.value = null;
    expect((await directionsGET(req("coords=29.22,79.51;29.23,79.52"))).status).toBe(401);
    session.value = { userId: "usr_rl", role: "student" };
    mem.store.set("geo:dir:rl:usr_rl", 90);
    expect((await directionsGET(req("coords=29.22,79.51;29.23,79.52"))).status).toBe(429);
  });
});

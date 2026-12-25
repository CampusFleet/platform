import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mem = vi.hoisted(() => ({ store: new Map<string, any>(), ttls: new Map<string, number | undefined>(), slots: new Map<string, number>() }));

vi.mock("@/lib/redis", () => ({
  redis: {
    incr: async (k: string) => {
      const n = (mem.store.get(k) ?? 0) + 1;
      mem.store.set(k, n);
      return n;
    },
    expire: async () => 1,
    set: async (k: string, _v: unknown, o?: { nx?: boolean; px?: number }) => {
      if (o?.nx && (mem.slots.get(k) ?? 0) > Date.now()) return null;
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

const session = vi.hoisted(() => ({ value: { userId: "usr_1", role: "student" } as any }));
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn(async () => session.value) }));

import { NextRequest } from "next/server";
import { geocodeProviderChain, normaliseGeocodeQuery, forwardGeocode, GEOCODE_TTL_SECONDS } from "@/lib/geo/geocode";
import { waitForGlobalSlot } from "@/lib/geo/rate-limit";
import { GET as geocodeGET } from "@/app/api/geo/geocode/route";
import { GET as reverseGET } from "@/app/api/geo/reverse-geocode/route";

const ENV = ["GEOCODE_PROVIDER", "PHOTON_URL", "NOMINATIM_URL", "GEOCODE_VIEWBOX", "GEOCODE_COUNTRY", "GEO_CONTACT_EMAIL", "TERMS_CONTACT_EMAIL", "GOOGLE_MAPS_API_KEY", "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY"];

const photonHit = (name = "Mukhani", countrycode = "IN") =>
  new Response(
    JSON.stringify({
      features: [
        { properties: { name: "Paris", city: "Paris", country: "France", countrycode: "FR" }, geometry: { coordinates: [2.35, 48.85] } },
        { properties: { name, city: "Haldwani", state: "Uttarakhand", postcode: "263139", countrycode }, geometry: { coordinates: [79.5185, 29.218] } },
      ],
    }),
    { status: 200 },
  );
const nominatimHit = () =>
  new Response(JSON.stringify([{ display_name: "Kathgodam, Haldwani, Nainital, Uttarakhand, India", lat: "29.26", lon: "79.54" }]), { status: 200 });

beforeEach(() => {
  mem.store.clear();
  mem.ttls.clear();
  mem.slots.clear();
  for (const k of ENV) vi.stubEnv(k, "");
  session.value = { userId: "usr_1", role: "student" };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const req = (path: string) => new NextRequest(`http://localhost${path}`);

describe("geocode provider chain", () => {
  it("is Photon → Nominatim; Google only with GEOCODE_PROVIDER=google", () => {
    vi.stubEnv("GOOGLE_MAPS_API_KEY", "k");
    expect(geocodeProviderChain()).toEqual(["photon", "nominatim"]);
    vi.stubEnv("GEOCODE_PROVIDER", "google");
    expect(geocodeProviderChain()).toEqual(["google", "photon", "nominatim"]);
    vi.stubEnv("NOMINATIM_URL", "off");
    expect(geocodeProviderChain()).toEqual(["google", "photon"]);
  });

  it("normalises queries for the cache", () => {
    expect(normaliseGeocodeQuery("  Mukhani,   HALDWANI. ")).toBe("mukhani, haldwani");
  });

  it("uses Photon with region bias and filters to India", async () => {
    const fetchMock = vi.fn(async () => photonHit());
    vi.stubGlobal("fetch", fetchMock);
    const items = await forwardGeocode("Mukhani Haldwani");
    const url = new URL(String((fetchMock.mock.calls[0] as any)[0]));
    expect(url.origin + url.pathname).toBe("https://photon.komoot.io/api/");
    expect(Number(url.searchParams.get("lat"))).toBeCloseTo(30.1, 1);
    expect(Number(url.searchParams.get("lon"))).toBeCloseTo(79.3, 1);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ mainText: "Mukhani", latitude: 29.218, longitude: 79.5185, provider: "photon" });
  });

  it("falls back to Nominatim with viewbox, countrycodes and a contact User-Agent", async () => {
    vi.stubEnv("GEO_CONTACT_EMAIL", "transport@example.edu");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchMock = vi.fn(async (url: string) => (url.includes("photon") ? new Response("down", { status: 503 }) : nominatimHit()));
    vi.stubGlobal("fetch", fetchMock);
    const items = await forwardGeocode("kathgodam");
    expect(items[0].provider).toBe("osm_nominatim");
    const [url, init] = fetchMock.mock.calls[1] as any;
    const u = new URL(url);
    expect(u.hostname).toBe("nominatim.openstreetmap.org");
    expect(u.searchParams.get("countrycodes")).toBe("in");
    expect(u.searchParams.get("viewbox")).toBe("77.5,28.7,81.1,31.5");
    expect(init.headers["User-Agent"]).toBe("CampusFleet/1.0 (transport@example.edu)");
  });

  it("does not call Google with a key unless opted in", async () => {
    vi.stubEnv("GOOGLE_MAPS_API_KEY", "k");
    const fetchMock = vi.fn(async () => photonHit());
    vi.stubGlobal("fetch", fetchMock);
    await forwardGeocode("mukhani");
    expect(fetchMock.mock.calls.every((c: any) => !String(c[0]).includes("googleapis"))).toBe(true);
  });

  it("caches 30 days on the normalised query", async () => {
    const fetchMock = vi.fn(async () => photonHit());
    vi.stubGlobal("fetch", fetchMock);
    await forwardGeocode("Mukhani Haldwani");
    await forwardGeocode("  mukhani   haldwani ");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(Array.from(mem.ttls.values())).toEqual([GEOCODE_TTL_SECONDS]);
  });

  it("the Nominatim slot allows one call per second across instances", async () => {
    expect(await waitForGlobalSlot("nominatim", 1000, 0)).toBe(true);
    expect(await waitForGlobalSlot("nominatim", 1000, 0)).toBe(false);
  });
});

describe("/api/geo/geocode and /api/geo/reverse-geocode", () => {
  it("require a session", async () => {
    session.value = null;
    expect((await geocodeGET(req("/api/geo/geocode?q=mukhani"))).status).toBe(401);
    expect((await reverseGET(req("/api/geo/reverse-geocode?lat=29.2&lng=79.5"))).status).toBe(401);
  });

  it("rate-limit at 20 per minute per user", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => photonHit()));
    for (let i = 0; i < 20; i++) expect((await geocodeGET(req(`/api/geo/geocode?q=mukhani`))).status).toBe(200);
    expect((await geocodeGET(req("/api/geo/geocode?q=mukhani"))).status).toBe(429);
  });

  it("returns the same response shape as before", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => photonHit()));
    const body = await (await geocodeGET(req("/api/geo/geocode?address=Mukhani"))).json();
    expect(body).toMatchObject({ success: true, latitude: 29.218, longitude: 79.5185, mainText: "Mukhani", provider: "photon" });
    expect(Array.isArray(body.results)).toBe(true);
  });

  it("reverse geocodes via Photon, rounded to ~11 m and cached", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ features: [{ properties: { name: "Lal Danth Tiraha", city: "Haldwani", state: "Uttarakhand" } }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const a = await (await reverseGET(req("/api/geo/reverse-geocode?lat=29.220549&lng=79.510529"))).json();
    const b = await (await reverseGET(req("/api/geo/reverse-geocode?lat=29.22051&lng=79.51049"))).json();
    expect(a).toMatchObject({ success: true, address: "Lal Danth Tiraha, Haldwani, Uttarakhand", provider: "photon" });
    expect(b.address).toBe(a.address);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as any)[0])).toContain("lat=29.2205&lon=79.5105");
  });

  it("reverse falls back to the coordinates when no service answers", async () => {
    vi.stubEnv("NOMINATIM_URL", "off");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    const body = await (await reverseGET(req("/api/geo/reverse-geocode?lat=29.2&lng=79.5"))).json();
    expect(body).toMatchObject({ success: true, provider: "coordinates-fallback" });
  });
});

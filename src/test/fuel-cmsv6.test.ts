import { afterEach, describe, expect, it, vi } from "vitest";
import fixture from "./fixtures/cmsv6-status.json";
const cache = new Map<string, any>();
vi.mock("@/lib/redis", () => ({
  cacheGet: vi.fn(async (k: string) => cache.get(k) ?? null),
  cacheSet: vi.fn(async (k: string, v: any) => void cache.set(k, v)),
  cacheDel: vi.fn(async (k: string) => void cache.delete(k)),
}));
import { CMSV6_FUEL_UNITS, getStatuses, parseFuelFields } from "@/lib/mdvr/cmsv6";
import { fuelLine } from "@/lib/fuel/labels";
process.env.CMSV6_BASE_URL = "https://fleet.lagaam.in";
process.env.CMSV6_USER = "u";
process.env.CMSV6_PASSWORD = "p";
afterEach(() => {
  vi.unstubAllGlobals();
  cache.clear();
});
const row = (id: string) => fixture.status.find((s) => s.id === id) as Record<string, unknown>;

describe("CMSV6 fuel, odometer and ignition", () => {
  it("keeps the unit assumptions in one place", () => {
    expect(CMSV6_FUEL_UNITS).toEqual({ fuelPerLitre: 100, metresPerKm: 1000, accOnMask: 2 });
  });
  it("no sensor: yl 0 is null, not 0 L; odometer and ignition still read", () => {
    expect(parseFuelFields(row("DEV-NOSENSOR"))).toEqual({ fuelLitres: null, odometerKm: 152340, engineOn: true });
  });
  it("sensor fitted: 1/100 L and metres converted", () => {
    expect(parseFuelFields(row("DEV-SENSOR"))).toEqual({ fuelLitres: 106.44, odometerKm: 161446.267, engineOn: true });
  });
  it("ACC bit off → engine off", () => {
    expect(parseFuelFields(row("DEV-ENGINE-OFF"))).toMatchObject({ fuelLitres: 45.2, engineOn: false });
  });
  it("missing and odd values become null", () => {
    expect(parseFuelFields(row("DEV-MISSING"))).toEqual({ fuelLitres: null, odometerKm: null, engineOn: null });
    expect(parseFuelFields(row("DEV-ODD"))).toEqual({ fuelLitres: null, odometerKm: null, engineOn: null });
    expect(parseFuelFields({ yl: null, lc: "", s1: 2.5 })).toEqual({ fuelLitres: null, odometerKm: null, engineOn: null });
  });
  it("getStatuses returns the parsed fields with the GPS fields", async () => {
    cache.set("cmsv6:jsession", "S1");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fixture))));
    const list = await getStatuses(fixture.status.map((s) => s.id));
    expect(list.find((s) => s.deviceId === "DEV-SENSOR")).toMatchObject({ online: true, speedKmh: 45.2, fuelLitres: 106.44, odometerKm: 161446.267, engineOn: true });
    expect(list.find((s) => s.deviceId === "DEV-NOSENSOR")).toMatchObject({ fuelLitres: null });
    expect(list.find((s) => s.deviceId === "DEV-ODD")).toMatchObject({ online: false, latitude: null, fuelLitres: null, odometerKm: null, engineOn: null });
  });
  it("bus page text", () => {
    expect(fuelLine(null)).toBe("Fuel: No fuel sensor fitted");
    expect(fuelLine({ fuelL: null, odometerKm: 152340 })).toBe("Fuel: No fuel sensor fitted · odometer 1,52,340 km");
    expect(fuelLine({ fuelL: 106.44, odometerKm: null })).toBe("Fuel: 106.4 L");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { getRoute } from "@/lib/road-distance";

// Google Routes leaves distanceMeters out of a leg that is 0 m (proto3 default), e.g. when the route's last
// stop is the campus itself. That used to give NaN, saved as null: every stop showed "Distance not set".
describe("getRoute with a 0 m leg (Google)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it("counts the missing leg distance as 0", async () => {
    vi.stubEnv("ROUTING_PROVIDER", "google");
    vi.stubEnv("GOOGLE_MAPS_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ routes: [{ distanceMeters: 12000, duration: "900s", legs: [{ distanceMeters: 12000, duration: "900s" }, { duration: "0s" }] }] }), { status: 200 })
      )
    );
    const r = await getRoute([
      { latitude: 29.2205, longitude: 79.5105 },
      { latitude: 29.375, longitude: 79.5294 },
      { latitude: 29.375, longitude: 79.5294 },
    ]);
    expect(r.legDistancesKm).toEqual([12, 0]);
    expect(r.legDistancesKm.every(Number.isFinite)).toBe(true);
  });
});

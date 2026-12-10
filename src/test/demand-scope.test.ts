import { describe, expect, it } from "vitest";
import { networkDemandStops } from "@/lib/maps/demand-scope";

const stop = (id: string, lat: number, lng: number) => ({ id, name: `Stop ${id}`, latitude: lat, longitude: lng }) as any;
const route = (id: string, campusId: string | undefined, stops: any[], isActive = true) =>
  ({ id, name: `Route ${id}`, campusId, isActive, stops: stops.map((s, i) => ({ stopId: s.id, stopOrder: i + 1, stop: s })) }) as any;

describe("networkDemandStops", () => {
  it("keeps only active routes of the campus and tags the route name", () => {
    const out = networkDemandStops(
      [route("a", "c1", [stop("1", 29.2, 79.5)]), route("b", "c2", [stop("2", 29.3, 79.6)]), route("c", "c1", [stop("3", 29.4, 79.4)], false)],
      "c1",
    );
    expect(out).toEqual([{ name: "Stop 1", lat: 29.2, lng: 79.5, routeName: "Route a" }]);
  });

  it("includes unlinked routes only when no route has a campus", () => {
    expect(networkDemandStops([route("a", undefined, [stop("1", 29.2, 79.5)])], "c1")).toHaveLength(1);
    expect(networkDemandStops([route("a", undefined, [stop("1", 29.2, 79.5)]), route("b", "c2", [])], "c1")).toHaveLength(0);
  });

  it("skips stops without coordinates and resolves stops by id", () => {
    const r = { id: "a", name: "Route a", campusId: "c1", isActive: true, stops: [{ stopId: "9" }, { stopId: "8", stop: stop("8", 0, 0) }] } as any;
    expect(networkDemandStops([r], "c1", [stop("9", 29.1, 79.1)])).toEqual([{ name: "Stop 9", lat: 29.1, lng: 79.1, routeName: "Route a" }]);
  });
});

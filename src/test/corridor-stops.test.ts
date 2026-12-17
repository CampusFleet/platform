import { describe, expect, it } from "vitest";
import {
  buildStudioPathPoints,
  detectBacktrackStops,
  escapeHtml,
  filterDepotsForCampus,
  normalizeStudioRouteStops,
  suggestStopOrder,
} from "@/lib/maps/corridor-stops";
import type { Campus, Route, Stop } from "@/lib/types";

const bhimtal: Campus = {
  id: "campus-gehu-bhimtal",
  name: "Bhimtal Campus",
  code: "GEHU-BHT",
  latitude: 29.375015,
  longitude: 79.529479,
} as Campus;

const stops: Stop[] = [
  { id: "stop-gaulapar", name: "Gaulapar - Jhutpur", code: "GLP", latitude: 29.2312, longitude: 79.5568, landmark: "", geofenceRadiusMeters: 80, campusId: bhimtal.id },
  { id: "stop-amritpur", name: "Amritpur", code: "AMR", latitude: 29.296037, longitude: 79.55892, landmark: "", geofenceRadiusMeters: 80, campusId: bhimtal.id },
  { id: "stop-kathgodam", name: "Kathgodam Railway Station Point", code: "KGM", latitude: 29.266646, longitude: 79.546635, landmark: "", geofenceRadiusMeters: 80, campusId: bhimtal.id, isBusMergeStop: true },
  { id: "stop-bhowali", name: "Bhowali Sanatorium Junction", code: "BWL", latitude: 29.383497, longitude: 79.518839, landmark: "", geofenceRadiusMeters: 80, campusId: bhimtal.id },
  { id: "stop-bhimtal-campus", name: "GEHU Bhimtal Campus Terminal", code: "BHT-TERM", latitude: 29.375015, longitude: 79.529479, landmark: "", geofenceRadiusMeters: 80, campusId: bhimtal.id },
  { id: "stop-near-depot", name: "Near Depot Stop", code: "NDP", latitude: 29.16765, longitude: 79.52745, landmark: "", geofenceRadiusMeters: 80, campusId: bhimtal.id },
  { id: "stop-depot-haldwani-central", name: "Haldwani Central Depot", code: "HLD-DEPOT", latitude: 29.167593, longitude: 79.527396, landmark: "", geofenceRadiusMeters: 120, campusId: bhimtal.id },
];

const depots = [
  { id: "depot-haldwani-central", name: "Haldwani Central", code: "HLD-DEPOT", latitude: 29.167593, longitude: 79.527396, campusId: "campus-gehu-bhimtal" },
  { id: "depot-dehradun-isbt", name: "Dehradun ISBT", code: "DDN-ISBT", latitude: 30.2858, longitude: 78.0098, campusId: "campus-geu-dehradun" },
];

describe("corridor-stops", () => {
  it("escapes HTML entities for InfoWindow rendering", () => {
    expect(escapeHtml(`<img src=x onerror="alert('xss')">&`)).toBe("&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;&amp;");
  });

  it("filters depots strictly to the active campus", () => {
    expect(filterDepotsForCampus(depots, "campus-gehu-bhimtal").map((d) => d.id)).toEqual(["depot-haldwani-central"]);
    expect(filterDepotsForCampus(depots, "campus-geu-dehradun").map((d) => d.id)).toEqual(["depot-dehradun-isbt"]);
    expect(filterDepotsForCampus(depots, null)).toEqual([]);
  });

  it("strips trailing campus terminal on HOME_TO_CAMPUS and never falls back to depots[0]", () => {
    const campusDepots = filterDepotsForCampus(depots, bhimtal.id);
    const route: Pick<Route, "direction" | "stops" | "restZoneId" | "destinationCampusId" | "campusId"> = {
      direction: "HOME_TO_CAMPUS",
      campusId: bhimtal.id,
      restZoneId: null,
      stops: [
        { stopId: "stop-gaulapar", stopOrder: 1, arrivalOffsetMinutes: 0, bufferTimeMinutes: 2, stop: stops[0] },
        { stopId: "stop-kathgodam", stopOrder: 2, arrivalOffsetMinutes: 20, bufferTimeMinutes: 2, stop: stops[2] },
        { stopId: "stop-bhimtal-campus", stopOrder: 3, arrivalOffsetMinutes: 60, bufferTimeMinutes: 2, stop: stops[4] },
      ],
    };
    const res = normalizeStudioRouteStops(route, stops, bhimtal, campusDepots);
    expect(res.stops.map((s) => s.id)).toEqual(["stop-gaulapar", "stop-kathgodam"]);
    expect(res.matchedDepot).toBeNull();
  });

  it("rejects cross-campus restZoneId when normalizing a route", () => {
    const campusDepots = filterDepotsForCampus(depots, bhimtal.id);
    const route: Pick<Route, "direction" | "stops" | "restZoneId" | "destinationCampusId" | "campusId"> = {
      direction: "HOME_TO_CAMPUS",
      campusId: bhimtal.id,
      restZoneId: "depot-dehradun-isbt",
      stops: [{ stopId: "stop-gaulapar", stopOrder: 1, arrivalOffsetMinutes: 0, bufferTimeMinutes: 2, stop: stops[0] }],
    };
    const res = normalizeStudioRouteStops(route, stops, bhimtal, campusDepots);
    expect(res.matchedDepot).toBeNull();
  });

  it("strips legacy synthetic depot stop by identity without removing nearby real stops", () => {
    const campusDepots = filterDepotsForCampus(depots, bhimtal.id);
    const route: Pick<Route, "direction" | "stops" | "restZoneId" | "destinationCampusId" | "campusId"> = {
      direction: "HOME_TO_CAMPUS",
      campusId: bhimtal.id,
      restZoneId: null,
      stops: [
        { stopId: "stop-near-depot", stopOrder: 1, arrivalOffsetMinutes: 0, bufferTimeMinutes: 2, stop: stops[5] },
        { stopId: "stop-bhimtal-campus", stopOrder: 2, arrivalOffsetMinutes: 50, bufferTimeMinutes: 2, stop: stops[4] },
        { stopId: "stop-depot-haldwani-central", stopOrder: 3, arrivalOffsetMinutes: 60, bufferTimeMinutes: 5, stop: stops[6] },
      ],
    };
    const res = normalizeStudioRouteStops(route, stops, bhimtal, campusDepots);
    expect(res.stops.map((s) => s.id)).toEqual(["stop-near-depot"]);
    expect(res.matchedDepot?.id).toBe("depot-haldwani-central");
  });

  it("separates revenue path from depot deadhead leg by direction", () => {
    const s1 = { latitude: stops[0].latitude, longitude: stops[0].longitude };
    const s2 = { latitude: stops[2].latitude, longitude: stops[2].longitude };
    const depot = { latitude: depots[0].latitude, longitude: depots[0].longitude };

    const inbound = buildStudioPathPoints(bhimtal, [s1, s2], "HOME_TO_CAMPUS", depot);
    expect(inbound.revenuePoints).toHaveLength(3);
    expect(inbound.revenuePoints[0]).toEqual({ lat: s1.latitude, lng: s1.longitude });
    expect(inbound.revenuePoints[2]).toEqual({ lat: bhimtal.latitude, lng: bhimtal.longitude });
    expect(inbound.depotLegPoints).toEqual([
      { lat: depot.latitude, lng: depot.longitude },
      { lat: s1.latitude, lng: s1.longitude },
    ]);

    const outbound = buildStudioPathPoints(bhimtal, [s2, s1], "CAMPUS_TO_HOME", depot);
    expect(outbound.revenuePoints[0]).toEqual({ lat: bhimtal.latitude, lng: bhimtal.longitude });
    expect(outbound.depotLegPoints).toEqual([
      { lat: s1.latitude, lng: s1.longitude },
      { lat: depot.latitude, lng: depot.longitude },
    ]);

    const noDepot = buildStudioPathPoints(bhimtal, [s1, s2], "HOME_TO_CAMPUS", null);
    expect(noDepot.depotLegPoints).toEqual([]);

    const c2c = buildStudioPathPoints(bhimtal, [s1, s2], "CAMPUS_TO_CAMPUS", depot);
    expect(c2c.revenuePoints).toHaveLength(2);
    expect(c2c.depotLegPoints).toEqual([]);
  });

  it("detects and fixes the route-bus-3 Amritpur/Kathgodam backtrack", () => {
    const badOrder = [
      { ...stops[0], order: 1 },
      { ...stops[1], order: 2 }, // Amritpur (north)
      { ...stops[2], order: 3 }, // Kathgodam (south!)
      { ...stops[3], order: 4 },
    ];
    const warnings = detectBacktrackStops(badOrder, bhimtal, "HOME_TO_CAMPUS");
    expect(warnings).toHaveLength(1);
    expect(warnings[0].stopId).toBe("stop-kathgodam");
    expect(warnings[0].jumpKm).toBeGreaterThan(2);

    const fixed = suggestStopOrder(badOrder, bhimtal, "HOME_TO_CAMPUS");
    expect(fixed.map((s) => s.id)).toEqual(["stop-gaulapar", "stop-kathgodam", "stop-amritpur", "stop-bhowali"]);
    expect(detectBacktrackStops(fixed, bhimtal, "HOME_TO_CAMPUS")).toEqual([]);
  });
});


import { describe, expect, it } from "vitest";
import {
  buildStopRouteCountMap,
  buildStudioPathPoints,
  canonicalizeCorridorForSave,
  detectBacktrackStops,
  escapeHtml,
  filterDepotsForCampus,
  findNearbyCatalogStops,
  normalizeStudioRouteStops,
  reorderStopToPosition,
  resolveCampusTerminalStop,
  selectNearestCampusDepot,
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

  it("strips trailing campus terminal on COMMUTER routes and never falls back to depots[0]", () => {
    const campusDepots = filterDepotsForCampus(depots, bhimtal.id);
    const route: Pick<Route, "routeKind" | "stops" | "restZoneId" | "destinationCampusId" | "campusId"> = {
      routeKind: "COMMUTER",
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
    const route: Pick<Route, "routeKind" | "stops" | "restZoneId" | "destinationCampusId" | "campusId"> = {
      routeKind: "COMMUTER",
      campusId: bhimtal.id,
      restZoneId: "depot-dehradun-isbt",
      stops: [{ stopId: "stop-gaulapar", stopOrder: 1, arrivalOffsetMinutes: 0, bufferTimeMinutes: 2, stop: stops[0] }],
    };
    const res = normalizeStudioRouteStops(route, stops, bhimtal, campusDepots);
    expect(res.matchedDepot).toBeNull();
  });

  it("strips legacy synthetic depot stop by identity without removing nearby real stops", () => {
    const campusDepots = filterDepotsForCampus(depots, bhimtal.id);
    const route: Pick<Route, "routeKind" | "stops" | "restZoneId" | "destinationCampusId" | "campusId"> = {
      routeKind: "COMMUTER",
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

    const dehradun: Campus = { id: "campus-geu-dehradun", name: "Dehradun Campus", code: "GEU-DDN", latitude: 30.2725, longitude: 77.9943 } as Campus;
    const directC2c = buildStudioPathPoints(bhimtal, [], "CAMPUS_TO_CAMPUS", depot, dehradun);
    expect(directC2c.revenuePoints).toEqual([
      { lat: bhimtal.latitude, lng: bhimtal.longitude },
      { lat: dehradun.latitude, lng: dehradun.longitude },
    ]);
    expect(directC2c.depotLegPoints).toEqual([]);
  });

  it("strips origin and destination campus terminals when normalizing INTER_CAMPUS routes", () => {
    const dehradun: Campus = { id: "campus-geu-dehradun", name: "Dehradun Campus", code: "GEU-DDN", latitude: 30.2725, longitude: 77.9943 } as Campus;
    const ddnTerminal: Stop = {
      id: "stop-ddn-campus",
      name: "Dehradun Campus Main Gate",
      code: "DDN-CMP",
      latitude: 30.2725,
      longitude: 77.9943,
      landmark: "",
      geofenceRadiusMeters: 80,
      campusId: dehradun.id,
    };
    const route: Pick<Route, "routeKind" | "stops" | "restZoneId" | "destinationCampusId" | "campusId"> = {
      routeKind: "INTER_CAMPUS",
      campusId: bhimtal.id,
      destinationCampusId: dehradun.id,
      restZoneId: null,
      stops: [
        { stopId: "stop-bhimtal-campus", stopOrder: 1, arrivalOffsetMinutes: 0, bufferTimeMinutes: 2, stop: stops[4] },
        { stopId: "stop-kathgodam", stopOrder: 2, arrivalOffsetMinutes: 30, bufferTimeMinutes: 2, stop: stops[2] },
        { stopId: "stop-ddn-campus", stopOrder: 3, arrivalOffsetMinutes: 300, bufferTimeMinutes: 2, stop: ddnTerminal },
      ],
    };
    const res = normalizeStudioRouteStops(route, [...stops, ddnTerminal], bhimtal, [], dehradun);
    expect(res.stops.map((s) => s.id)).toEqual(["stop-kathgodam"]);
    expect(res.matchedDepot).toBeNull();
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

  it("avoids cross-road zig-zags on parallel roads via open-path Held-Karp optimization", () => {
    const westFar = { ...stops[0], id: "w-far", name: "West Far", latitude: 29.22, longitude: 79.45, order: 1 };
    const eastMid = { ...stops[0], id: "e-mid", name: "East Mid", latitude: 29.27, longitude: 79.58, order: 2 };
    const westNear = { ...stops[0], id: "w-near", name: "West Near", latitude: 29.28, longitude: 79.46, order: 3 };
    const eastNear = { ...stops[0], id: "e-near", name: "East Near", latitude: 29.33, longitude: 79.56, order: 4 };

    // Shuffled radial order would jump West -> East -> West -> East.
    const shuffled = [westNear, eastMid, eastNear, westFar].map((s, idx) => ({ ...s, order: idx + 1 }));
    const outbound = suggestStopOrder(shuffled, bhimtal, "CAMPUS_TO_HOME");
    // Optimal outward chain goes down one side cleanly before crossing only once (or visiting east then west), never 3 crossings.
    const idsOut = outbound.map((s) => s.id);
    const transitions = idsOut.slice(1).filter((id, i) => id[0] !== idsOut[i][0]).length;
    expect(transitions).toBe(1);
    const inbound = suggestStopOrder(shuffled, bhimtal, "HOME_TO_CAMPUS");
    expect(inbound.map((s) => s.id)).toEqual([...idsOut].reverse());
  });

  it("detects nearby catalog stops within 250 m and excludes assigned stops", () => {
    const nearKgm = { latitude: stops[2].latitude + 0.0008, longitude: stops[2].longitude }; // ~89 m north
    const matches = findNearbyCatalogStops(nearKgm, stops, new Set(["stop-amritpur"]), 250);
    expect(matches[0]?.stop.id).toBe("stop-kathgodam");
    expect(matches[0]?.distanceMeters).toBeLessThan(150);

    const excluded = findNearbyCatalogStops(nearKgm, stops, new Set(["stop-kathgodam"]), 250);
    expect(excluded).toHaveLength(0);
  });

  it("resolves campus terminal strictly via terminal identity rather than first generic campus stop", () => {
    const mixedOrderStops: Stop[] = [
      stops[0], // stop-gaulapar ALSO has campusId: bhimtal.id!
      stops[4], // stop-bhimtal-campus
    ];
    const resolved = resolveCampusTerminalStop(bhimtal, mixedOrderStops);
    expect(resolved.isDraft).toBe(false);
    expect(resolved.stop.id).toBe("stop-bhimtal-campus");

    const missingTerminal = resolveCampusTerminalStop(bhimtal, [stops[0]]);
    expect(missingTerminal.isDraft).toBe(true);
    expect(missingTerminal.stop.id).toBe("campus-stop-campus-gehu-bhimtal");
  });

  it("reorders stops cleanly to arbitrary target # and counts shared routes", () => {
    const seq = [
      { id: "a", order: 1 },
      { id: "b", order: 2 },
      { id: "c", order: 3 },
      { id: "d", order: 4 },
    ];
    expect(reorderStopToPosition(seq, "d", 1).map((s) => `${s.id}:${s.order}`)).toEqual(["d:1", "a:2", "b:3", "c:4"]);
    expect(reorderStopToPosition(seq, "a", 99).map((s) => `${s.id}:${s.order}`)).toEqual(["b:1", "c:2", "d:3", "a:4"]);

    const counts = buildStopRouteCountMap([
      { stops: [{ stopId: "stop-kathgodam" }, { stopId: "stop-gaulapar" }] },
      { stops: [{ stopId: "stop-kathgodam" }, { stopId: "stop-amritpur" }] },
    ]);
    expect(counts.get("stop-kathgodam")).toBe(2);
    expect(counts.get("stop-gaulapar")).toBe(1);
  });

  it("auto-selects campus depot for single/multi-depot COMMUTER corridors and skips INTER_CAMPUS", () => {
    const multiDepots = [
      ...depots,
      { id: "depot-bhowali-hill", name: "Bhowali Hill", code: "BWL-DEPOT", latitude: 29.383, longitude: 79.518, campusId: bhimtal.id },
    ];
    // Single campus depot immediately selected
    expect(selectNearestCampusDepot([stops[0]], "COMMUTER", depots, bhimtal.id)?.id).toBe("depot-haldwani-central");
    // Multi-depot chooses closest to outer terminus (stop-gaulapar is near Haldwani; stop-bhowali is near Bhowali Hill)
    expect(selectNearestCampusDepot([stops[0], stops[2]], "HOME_TO_CAMPUS", multiDepots, bhimtal.id)?.id).toBe("depot-haldwani-central");
    expect(selectNearestCampusDepot([stops[3], stops[2]], "HOME_TO_CAMPUS", multiDepots, bhimtal.id)?.id).toBe("depot-bhowali-hill");
    // Evening preview inspects the last stop as the outer stop
    expect(selectNearestCampusDepot([stops[2], stops[3]], "CAMPUS_TO_HOME", multiDepots, bhimtal.id)?.id).toBe("depot-bhowali-hill");
    // Inter-campus shuttles never auto-assign an overnight depot
    expect(selectNearestCampusDepot([stops[0]], "INTER_CAMPUS", multiDepots, bhimtal.id)).toBeNull();
  });

  it("canonicalizes COMMUTER corridors from Evening preview back to Outer -> Campus without affecting INTER_CAMPUS", () => {
    const studioStops = [
      { id: "stop-kathgodam", order: 1, name: "KGM", code: "KGM", latitude: 29.26, longitude: 79.54 },
      { id: "stop-gaulapar", order: 2, name: "GLP", code: "GLP", latitude: 29.23, longitude: 79.55 },
    ];
    const fromEvening = canonicalizeCorridorForSave(studioStops, "CAMPUS_TO_HOME", "COMMUTER");
    expect(fromEvening.routeKind).toBe("COMMUTER");
    expect(fromEvening.stops.map((s) => `${s.id}:${s.order}`)).toEqual(["stop-gaulapar:1", "stop-kathgodam:2"]);

    const inter = canonicalizeCorridorForSave(studioStops, "CAMPUS_TO_CAMPUS", "INTER_CAMPUS");
    expect(inter.routeKind).toBe("INTER_CAMPUS");
    expect(inter.stops.map((s) => `${s.id}:${s.order}`)).toEqual(["stop-kathgodam:1", "stop-gaulapar:2"]);
  });
});


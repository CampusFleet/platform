import { describe, expect, it } from "vitest";
import { areasFromRows, cleanPolygon, effectiveRadius, isInside, pointInPolygon, placeKey } from "@/lib/fleet/areas";

const campus = { id: "c1", name: "Bhimtal", latitude: 29.375015, longitude: 79.529479, geofence_radius: 100, parking_latitude: 29.3762, parking_longitude: 79.5301, parking_radius_m: 80, parking_bays: 20 };
const depot = { id: "hld", name: "Haldwani", latitude: 29.2205, longitude: 79.5105, geofence_radius: null, fleet_capacity: 25, campus_id: "c1" };

describe("fleet areas", () => {
  it("applies minimum sizes and defaults", () => {
    expect(effectiveRadius("CAMPUS_GATE", 100)).toBe(200);
    expect(effectiveRadius("REST_DEPOT", null)).toBe(200);
    expect(effectiveRadius("STOP", 80)).toBe(100);
    expect(effectiveRadius("CAMPUS_PARKING", 400)).toBe(400);
  });
  it("builds gate, parking and depot areas", () => {
    const a = areasFromRows({ campuses: [campus], restZones: [depot] });
    expect(a.map((x) => x.kind)).toEqual(["CAMPUS_GATE", "CAMPUS_PARKING", "REST_DEPOT"]);
    expect(a[1]).toMatchObject({ radiusM: 100, capacity: 20 });
    expect(a.map(placeKey)).toEqual(["campus:c1", "campus:c1", "depot:hld"]);
  });
  it("counts a bus inside a circle, widened by GPS accuracy up to 50 m", () => {
    const [gate] = areasFromRows({ campuses: [campus] });
    // ~220 m north of the gate centre (radius 200 m)
    const lat = 29.375015 + 220 / 111_320;
    expect(isInside(gate, lat, 79.529479, 0)).toBe(false);
    expect(isInside(gate, lat, 79.529479, 30)).toBe(true);
    expect(isInside(gate, 29.375015 + 300 / 111_320, 79.529479, 500)).toBe(false); // accuracy margin capped at 50 m
  });
  it("uses a drawn polygon when there is one", () => {
    const poly = cleanPolygon({ type: "Polygon", coordinates: [[[79.529, 29.375], [79.531, 29.375], [79.531, 29.377], [79.529, 29.377]]] })!;
    expect(poly.coordinates[0]).toHaveLength(5); // closed
    expect(pointInPolygon(poly, 29.376, 79.530)).toBe(true);
    expect(pointInPolygon(poly, 29.378, 79.530)).toBe(false);
    const area = { latitude: 0, longitude: 0, radiusM: 0, polygon: poly };
    expect(isInside(area, 29.3771, 79.530, 20)).toBe(true); // ~11 m outside the edge, within accuracy
    expect(cleanPolygon({ type: "Polygon", coordinates: [[[1, 1], [2, 2]]] })).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { stepZone, stepZones, EMPTY_TRACK, type GpsReading, type ZoneTrack } from "@/lib/fleet/zones";

const area = { latitude: 29.375, longitude: 79.529, radiusM: 200, polygon: null };
const north = (m: number) => 29.375 + m / 111_320;
const at = (s: number) => 1_700_000_000_000 + s * 1000;
const r = (m: number, s: number, speed = 30, acc = 10): GpsReading => ({ latitude: north(m), longitude: 79.529, accuracyM: acc, speedKmh: speed, at: at(s) });

function run(readings: GpsReading[]) {
  let t: ZoneTrack = EMPTY_TRACK;
  const events: string[] = [];
  for (const x of readings) {
    const o = stepZone(t, area, x);
    t = o.track;
    if (o.event) events.push(o.event.type);
  }
  return { t, events };
}

describe("bus arriving at and leaving an area", () => {
  it("a bus parking arrives (slow inside)", () => {
    expect(run([r(800, 0), r(150, 20, 20), r(40, 40, 2)]).events).toEqual(["ENTER"]);
  });
  it("a bus driving past does not arrive", () => {
    expect(run([r(400, 0), r(100, 10), r(-150, 20), r(-500, 30)]).events).toEqual([]);
  });
  it("a bus inside for 60 s arrives even when GPS reports speed", () => {
    const o = run([r(50, 0), r(60, 30), r(40, 61)]);
    expect(o.events).toEqual(["ENTER"]);
    expect(o.t.enteredAt).toBe(at(0));
  });
  it("one jumpy reading outside does not make it leave; two do", () => {
    expect(run([r(10, 0, 0), r(400, 10), r(20, 20, 0)]).events).toEqual(["ENTER"]);
    expect(run([r(10, 0, 0), r(400, 10), r(500, 20)]).events).toEqual(["ENTER", "LEAVE"]);
  });
  it("readings at the edge stay inside thanks to the 50 m leave buffer", () => {
    expect(run([r(10, 0, 0), r(230, 10), r(240, 20), r(220, 30)]).events).toEqual(["ENTER"]);
  });
  it("rough readings (over 150 m) never arrive", () => {
    expect(run([r(10, 0, 0, 300), r(10, 100, 0, 300)]).events).toEqual([]);
  });
  it("tracks only areas near the bus", () => {
    const areas = [{ ...area, kind: "CAMPUS_GATE" as const, id: "c1", name: "C", capacity: null, campusId: "c1", key: "CAMPUS_GATE:c1" },
      { latitude: 28.0, longitude: 77.0, radiusM: 200, polygon: null, kind: "REST_DEPOT" as const, id: "far", name: "F", capacity: 5, campusId: "c1", key: "REST_DEPOT:far" }];
    const o = stepZones({}, areas, r(10, 0, 0));
    expect(o.events.map((e) => e.key)).toEqual(["CAMPUS_GATE:c1"]);
    expect(Object.keys(o.tracks)).toEqual(["CAMPUS_GATE:c1"]);
  });
});

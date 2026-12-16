import { describe, expect, it } from "vitest";
import { findOverflows, peakParked, shiftReadiness } from "@/lib/fleet/capacity";
import type { DayStep } from "@/lib/fleet/bus-day";

const run = (to: string, start: number): DayStep => ({ kind: "RUN", from: "campus:c1", to, start, end: start + 60 });
const park = (start: number, end: number): DayStep => ({ kind: "PARK", from: "campus:c1", to: "campus:c1", start, end });
const drive = (c: string, d: string) => ({ "c1|hld": 50, "c1|kgm": 35, "c1|blw": 15 } as Record<string, number>)[`${c}|${d}`];
const places = [
  { place: "depot:hld", name: "Haldwani", capacity: 1, campusId: "c1" },
  { place: "depot:kgm", name: "Kathgodam", capacity: 2, campusId: "c1" },
  { place: "campus:c1", name: "Bhimtal parking", capacity: 1, campusId: "c1" },
];

describe("places filling up", () => {
  it("suggests another depot with room for the extra bus", () => {
    const days = new Map<number, DayStep[]>([[1, [run("depot:hld", 960)]], [2, [run("depot:hld", 960)]]]);
    const o = findOverflows({ days, places, driveMin: drive });
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({ place: "depot:hld", overBy: 1 });
    expect(o[0].fixes).toEqual([{ busId: 2, toPlace: "depot:kgm", toName: "Kathgodam", extraEmptyMin: 0 }]);
  });
  it("only warns when no depot has room", () => {
    const full = [{ ...places[0] }, { ...places[1], capacity: 0 }];
    const days = new Map<number, DayStep[]>([[1, [run("depot:hld", 960)]], [2, [run("depot:hld", 960)]]]);
    expect(findOverflows({ days, places: full, driveMin: drive })[0].fixes[0].toPlace).toBeNull();
  });
  it("counts buses parked at campus at the same time", () => {
    const days = new Map<number, DayStep[]>([[1, [park(500, 900)]], [2, [park(600, 700)]], [3, [park(910, 950)]]]);
    expect(peakParked(days, "campus:c1")).toBe(2);
    expect(findOverflows({ days, places, driveMin: drive }).find((x) => x.place === "campus:c1")?.overBy).toBe(1);
  });
  it("reports runs without a bus by starting place", () => {
    const r = shiftReadiness([
      { routeId: "a", shiftId: "am", busId: 1, from: "depot:hld" },
      { routeId: "b", shiftId: "am", busId: null, from: "depot:kgm" },
      { routeId: "c", shiftId: "pm", busId: 2, from: "campus:c1" },
    ]);
    expect(r).toEqual([
      { shiftId: "am", runs: 2, withBus: 1, short: [{ place: "depot:kgm", count: 1 }] },
      { shiftId: "pm", runs: 1, withBus: 1, short: [] },
    ]);
  });
});

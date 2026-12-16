import { describe, expect, it } from "vitest";
import { planBusDays, placeAt, type DayRun, type DayBus } from "@/lib/fleet/bus-day";

const drive = (c: string, d: string) => ({ "c1|hld": 50, "c1|kgm": 35 } as Record<string, number>)[`${c}|${d}`];
const routeCampus = () => "c1";
const run = (p: Partial<DayRun>): DayRun => ({ routeId: "r44", shiftId: "am", direction: "HOME_TO_CAMPUS", start: 7 * 60 + 15, end: 8 * 60 + 30, campusId: "c1", depotId: "hld", ...p });
const bus = (p: Partial<DayBus>): DayBus => ({ id: 50, routeId: "r44", campusId: "c1", homeDepotId: "hld", ...p });

describe("a day for each bus", () => {
  it("morning in, park at campus, evening out, sleep at the depot", () => {
    const p = planBusDays({
      runs: [run({}), run({ shiftId: "pm", direction: "CAMPUS_TO_HOME", start: 16 * 60 + 30, end: 18 * 60 })],
      buses: [bus({})],
      driveMin: drive,
      routeCampus,
    });
    expect(p.assignments.map((a) => a.busId)).toEqual([50, 50]);
    expect(p.days.get(50)!.map((s) => s.kind)).toEqual(["RUN", "PARK", "RUN"]);
    expect(p.emptyMinutes).toBe(0);
    expect(placeAt(p.days.get(50)!, 12 * 60, "depot:hld")).toBe("campus:c1");
    expect(placeAt(p.days.get(50)!, 7 * 60 + 30, "depot:hld")).toBe("road");
  });
  it("a second incoming run needs an empty drive back to the depot, or another bus", () => {
    const runs = [run({}), run({ shiftId: "am2", start: 9 * 60, end: 10 * 60 })];
    const one = planBusDays({ runs, buses: [bus({})], driveMin: drive, routeCampus });
    // 8:30 + 20 turnaround + 50 empty = 9:40 > 9:00 → no bus
    expect(one.assignments.map((a) => a.busId)).toEqual([50, null]);
    const two = planBusDays({ runs, buses: [bus({}), bus({ id: 4, routeId: "r50", homeDepotId: "hld" })], driveMin: drive, routeCampus });
    expect(two.assignments.map((a) => a.busId)).toEqual([50, 4]); // shared bus of the same campus and depot
  });
  it("prefers no empty driving over the route's own bus", () => {
    const p = planBusDays({
      runs: [run({ routeId: "r50", depotId: "kgm" })],
      buses: [bus({ id: 4, routeId: "r50", homeDepotId: "hld" }), bus({ id: 7, routeId: "r9", homeDepotId: "kgm" })],
      driveMin: drive,
      routeCampus,
    });
    expect(p.assignments[0].busId).toBe(7);
  });
  it("adds the empty drive home at night and keeps fixed runs", () => {
    const p = planBusDays({
      runs: [run({ direction: "CAMPUS_TO_HOME", depotId: "kgm", start: 16 * 60, end: 17 * 60, fixedBusId: 50 })],
      buses: [bus({})],
      driveMin: drive,
      routeCampus,
    });
    const steps = p.days.get(50)!;
    expect(steps.map((s) => `${s.kind}:${s.to}`)).toEqual(["EMPTY:campus:c1", "RUN:depot:kgm", "EMPTY:depot:hld"]);
    expect(p.emptyMinutes).toBe(50 + 120); // hld→campus 50, kgm→hld via campus (unknown) 120
  });
  it("never shares buses across campuses", () => {
    const p = planBusDays({ runs: [run({ campusId: "c2" })], buses: [bus({ routeId: "rX", campusId: "c1" })], driveMin: drive, routeCampus: () => "c2" });
    expect(p.assignments[0].busId).toBeNull();
  });
});

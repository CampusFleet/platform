import { describe, expect, it } from "vitest";
import { combineRuns, type CombineRun } from "@/lib/fleet/combine";

// Minutes between places (symmetric).
const M: Record<string, number> = {
  "campus|pili": 75, "campus|bhakda": 78, "pili|bhakda": 3,
  "campus|depot:hld": 80, "bhakda|depot:hld": 2, "pili|depot:hld": 4,
  "campus|depot:iti": 79, "pili|depot:iti": 2, "bhakda|depot:iti": 5, "depot:hld|depot:iti": 5,
  "campus|far": 40, "far|bhakda": 60, "far|pili": 60, "far|depot:far": 2, "campus|depot:far": 42, "depot:far|pili": 62, "depot:far|bhakda": 62, "depot:far|depot:hld": 60, "depot:far|depot:iti": 60, "far|depot:hld": 60, "far|depot:iti": 60,
};
const time = (a: string, b: string) => (a === b ? 0 : M[`${a}|${b}`] ?? M[`${b}|${a}`]);

const r44: CombineRun = { tripId: "t44", busId: 50, capacity: 31, stops: [{ stopId: "bhakda", riders: 2 }], endPlace: "depot:hld", homePlace: "depot:hld" };
const r50: CombineRun = { tripId: "t50", busId: 4, capacity: 31, stops: [{ stopId: "pili", riders: 2 }], endPlace: "depot:iti", homePlace: "depot:iti" };

describe("outgoing combined runs", () => {
  it("your 4 students: no saving while both buses must be back at their depots for tomorrow", () => {
    // Bus 50 would still drive 80 min empty to Haldwani for route 44's morning run: same driving as now.
    expect(combineRuns({ runs: [r44, r50], time }).plan).toHaveLength(0);
  });
  it("your 4 students: two buses become one when tomorrow's morning runs do not need the second bus there", () => {
    // Haldwani and the ITI depot are 5 min apart; tomorrow one bus at Haldwani is enough (route 44's run), and
    // the joined bus ends there.
    const { plan, savedMin, sleep } = combineRuns({
      runs: [r44, { ...r50, endPlace: "depot:hld", homePlace: "depot:hld" }],
      time,
      needTomorrow: new Map([["depot:hld", 1]]),
    });
    expect(plan).toHaveLength(1);
    expect(plan[0].absorbed).toHaveLength(1);
    expect(plan[0].stops.sort()).toEqual(["bhakda", "pili"]);
    expect(savedMin).toBeGreaterThan(60);
    expect(Array.from(sleep.values())).toEqual(["campus"]); // the other bus sleeps in the campus parking
  });
  it("keeps two buses when a rider would be more than 25% later", () => {
    const far: CombineRun = { tripId: "tf", busId: 9, capacity: 31, stops: [{ stopId: "far", riders: 2 }], endPlace: "depot:far", homePlace: "depot:far" };
    const { plan } = combineRuns({ runs: [r44, far], time });
    expect(plan).toHaveLength(0);
  });
  it("keeps two buses when the riders do not fit with 2 spare seats", () => {
    const { plan } = combineRuns({ runs: [{ ...r44, stops: [{ stopId: "bhakda", riders: 15 }] }, { ...r50, stops: [{ stopId: "pili", riders: 15 }] }], time });
    expect(plan).toHaveLength(0);
  });
  it("leaves runs alone when road times are unknown", () => {
    const { plan } = combineRuns({ runs: [r44, { ...r50, stops: [{ stopId: "nowhere", riders: 1 }] }], time });
    expect(plan).toHaveLength(0);
  });
});

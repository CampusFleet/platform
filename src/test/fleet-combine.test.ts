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
    expect(plan[0].hasDriver).toBe(true);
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
  it("picks the smallest bus that fits riders + 2 spare seats, and upgrades when a third run pushes it over", () => {
    const small: CombineRun = { tripId: "ts", busId: 51, capacity: 12, hasDriver: true, hasConductor: true, stops: [{ stopId: "bhakda", riders: 2 }], endPlace: "depot:hld", homePlace: "depot:hld" };
    const big: CombineRun = { tripId: "tb", busId: 2, capacity: 40, hasDriver: true, hasConductor: true, stops: [{ stopId: "pili", riders: 4 }], endPlace: "depot:hld", homePlace: "depot:hld" };
    const mid: CombineRun = { tripId: "tm", busId: 50, capacity: 31, hasDriver: true, hasConductor: true, stops: [{ stopId: "bhakda", riders: 5 }], endPlace: "depot:hld", homePlace: "depot:hld" };

    // 6 riders (+2 spare = 8) fits the 12-seat bus instead of the 40-seat bus.
    const two = combineRuns({ runs: [big, small], time, needTomorrow: new Map([["depot:hld", 1]]) });
    expect(two.plan).toHaveLength(1);
    expect(two.plan[0].busId).toBe(51);

    // 11 riders (+2 spare = 13) exceeds the 12-seat bus, so it upgrades to the 31-seat bus (not 40).
    const three = combineRuns({ runs: [big, small, mid], time, needTomorrow: new Map([["depot:hld", 1]]) });
    expect(three.plan).toHaveLength(1);
    expect(three.plan[0].busId).toBe(50);
  });
  it("prefers a bus with a driver over a smaller or fuller crewless bus (Bus 50 vs Bus 4 trap)", () => {
    const bus50NoCrew: CombineRun = { tripId: "t50", busId: 50, capacity: 31, hasDriver: false, hasConductor: false, stops: [{ stopId: "bhakda", riders: 4 }], endPlace: "depot:hld", homePlace: "depot:hld" };
    const bus4Crewed: CombineRun = { tripId: "t4", busId: 53, capacity: 31, hasDriver: true, hasConductor: true, stops: [{ stopId: "pili", riders: 3 }], endPlace: "depot:hld", homePlace: "depot:hld" };
    const res = combineRuns({ runs: [bus50NoCrew, bus4Crewed], time, needTomorrow: new Map([["depot:hld", 1]]) });
    expect(res.plan).toHaveLength(1);
    expect(res.plan[0].busId).toBe(53);
    expect(res.plan[0].hasDriver).toBe(true);
  });
  it("still picks the smallest fitting bus when none have a driver and flags hasDriver: false for manager alert", () => {
    const smallNoCrew: CombineRun = { tripId: "ts", busId: 51, capacity: 12, hasDriver: false, stops: [{ stopId: "bhakda", riders: 2 }], endPlace: "depot:hld", homePlace: "depot:hld" };
    const bigNoCrew: CombineRun = { tripId: "tb", busId: 2, capacity: 40, hasDriver: false, stops: [{ stopId: "pili", riders: 3 }], endPlace: "depot:hld", homePlace: "depot:hld" };
    const res = combineRuns({ runs: [smallNoCrew, bigNoCrew], time, needTomorrow: new Map([["depot:hld", 1]]) });
    expect(res.plan).toHaveLength(1);
    expect(res.plan[0].busId).toBe(51);
    expect(res.plan[0].hasDriver).toBe(false);
  });
  it("breaks same-capacity ties by conductor, then most riders, then lowest busId, and skips 0-capacity buses", () => {
    const noCond: CombineRun = { tripId: "tn", busId: 1, capacity: 31, hasDriver: true, hasConductor: false, stops: [{ stopId: "bhakda", riders: 6 }], endPlace: "depot:hld", homePlace: "depot:hld" };
    const withCond: CombineRun = { tripId: "tw", busId: 9, capacity: 31, hasDriver: true, hasConductor: true, stops: [{ stopId: "pili", riders: 2 }], endPlace: "depot:hld", homePlace: "depot:hld" };
    expect(combineRuns({ runs: [noCond, withCond], time, needTomorrow: new Map([["depot:hld", 1]]) }).plan[0].busId).toBe(9);

    const less: CombineRun = { tripId: "tl", busId: 1, capacity: 31, hasDriver: true, hasConductor: true, stops: [{ stopId: "bhakda", riders: 2 }], endPlace: "depot:hld", homePlace: "depot:hld" };
    const more: CombineRun = { tripId: "tm", busId: 9, capacity: 31, hasDriver: true, hasConductor: true, stops: [{ stopId: "pili", riders: 5 }], endPlace: "depot:hld", homePlace: "depot:hld" };
    expect(combineRuns({ runs: [less, more], time, needTomorrow: new Map([["depot:hld", 1]]) }).plan[0].busId).toBe(9);

    const zeroCap: CombineRun = { tripId: "tz", busId: 1, capacity: 0, hasDriver: true, stops: [{ stopId: "bhakda", riders: 2 }], endPlace: "depot:hld", homePlace: "depot:hld" };
    const valid: CombineRun = { tripId: "tv", busId: 9, capacity: 31, hasDriver: true, stops: [{ stopId: "pili", riders: 2 }], endPlace: "depot:hld", homePlace: "depot:hld" };
    expect(combineRuns({ runs: [zeroCap, valid], time, needTomorrow: new Map([["depot:hld", 1]]) }).plan[0].busId).toBe(9);
  });
});

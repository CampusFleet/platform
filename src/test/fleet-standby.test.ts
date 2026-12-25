import { describe, expect, it } from "vitest";
import { CUTOFF_WARNING, cutoffAdvice, cutoffHint, longestDepotDriveMinutes, recommendedCutoffMinutes } from "@/lib/shifts/cutoff-advice";
import {
  calledCrewMessage,
  calledTail,
  decideAtChartLock,
  freedBusNote,
  freedCrewMessage,
  planFreedBus,
  releasedCrewMessage,
  releasedTail,
  standbyManagerMessage,
  type Cover,
  type PlanStep,
} from "@/lib/fleet/freed-bus";
import { readinessOf } from "@/lib/fleet/readiness-watch";
describe("cutoff advice", () => {
  it("is the longest depot drive + 10, rounded up to 5", () => {
    expect(recommendedCutoffMinutes([25, 40, 12])).toBe(50);
    expect(recommendedCutoffMinutes([43])).toBe(55);
    expect(recommendedCutoffMinutes([41.2])).toBe(55); // 42 + 10 = 52 → 55
    expect(recommendedCutoffMinutes([35])).toBe(45);
  });
  it("counts an unknown drive as 60 min", () => {
    expect(recommendedCutoffMinutes([20, null])).toBe(70);
    expect(recommendedCutoffMinutes([undefined])).toBe(70);
    expect(recommendedCutoffMinutes([Number.NaN, 30])).toBe(70);
    expect(longestDepotDriveMinutes([20, null])).toBe(60);
  });
  it("has no advice without depots", () => {
    expect(recommendedCutoffMinutes([])).toBeNull();
    expect(cutoffAdvice(5, null)).toBe("ok");
  });
  it("warns only below the recommendation", () => {
    expect(cutoffAdvice(45, 50)).toBe("warn");
    expect(cutoffAdvice(50, 50)).toBe("ok");
    expect(cutoffAdvice(90, 50)).toBe("ok");
  });
  it("hint and warning texts", () => {
    expect(cutoffHint(40, 50)).toBe("Recommended: at least 50 min (longest depot drive 40 min + 10). Then a bus waiting at its depot can still reach campus after the chart locks.");
    expect(CUTOFF_WARNING).toBe("Lower than recommended: a standby bus at the depot may not reach campus in time.");
  });
});
// Bus 12: morning run depot:H → campus:C (merged at 07:40), parks, evening run 16:15 campus → depot:H, night drive.
const morning: PlanStep = { seq: 1, kind: "RUN", from: "depot:H", to: "campus:C", start: 420, end: 480, routeId: "r1", shiftId: "am", tripId: "t-am" };
const park: PlanStep = { seq: 2, kind: "PARK", from: "campus:C", to: "campus:C", start: 500, end: 975 };
const evening: PlanStep = { seq: 3, kind: "RUN", from: "campus:C", to: "depot:H", start: 975, end: 1035, routeId: "r1", shiftId: "pm", tripId: "t-pm" };
const night: PlanStep = { seq: 4, kind: "EMPTY", from: "depot:H", to: "depot:H", start: 1055, end: 1055 };
const drive = (a: string, b: string) => (a === b ? 0 : a.startsWith("stop:") ? 20 : 40);
const base = { mergedTripId: "t-am", now: 460, at: "stop:S", homeDepot: "depot:H", drive };
describe("freed bus at merge execution", () => {
  it("HOME when there is no later run: empty to the home depot, later PARK steps dropped", () => {
    const p = planFreedBus({ ...base, steps: [morning, { ...park, end: 1000 }], chartLock: () => null })!;
    expect(p.decision).toBe("HOME");
    expect(p.fromSeq).toBe(1);
    expect(p.steps).toEqual([{ kind: "EMPTY", from: "depot:H", to: "depot:H", start: 420, end: 480 }]);
    expect(p.standby).toBeUndefined();
  });
  it("STANDBY when a later run from campus has time: depot, park until the chart lock, then empty to campus", () => {
    const p = planFreedBus({ ...base, steps: [morning, park, evening, night], chartLock: () => 945 })!;
    expect(p.decision).toBe("STANDBY");
    expect(p.steps.map((s) => [s.kind, s.from, s.to, s.start, s.end])).toEqual([
      ["EMPTY", "depot:H", "depot:H", 420, 480],
      ["PARK", "depot:H", "depot:H", 480, 945],
      ["EMPTY", "depot:H", "campus:C", 945, 985],
      ["RUN", "campus:C", "depot:H", 975, 1035],
      ["EMPTY", "depot:H", "depot:H", 1055, 1055],
    ]);
    expect(p.standby).toEqual({ tripId: "t-pm", decideAt: 945, depot: "depot:H", runStart: 975, shiftId: "pm" });
  });
  it("CAMPUS when the chart lock is too close to go back and come again (today's behaviour)", () => {
    // 50 min to the lock < 20 (stop → depot) + 40 (depot → campus)
    const p = planFreedBus({ ...base, steps: [morning, park, evening, night], chartLock: () => 510 })!;
    expect(p.decision).toBe("CAMPUS");
    expect(p.steps[0]).toEqual({ kind: "EMPTY", from: "depot:H", to: "campus:C", start: 420, end: 480 });
    expect(p.steps.slice(1).map((s) => s.kind)).toEqual(["PARK", "RUN", "EMPTY"]);
  });
  it("CAMPUS when the home depot or the chart lock is unknown", () => {
    expect(planFreedBus({ ...base, homeDepot: null, steps: [morning, park, evening], chartLock: () => 945 })!.decision).toBe("CAMPUS");
    expect(planFreedBus({ ...base, steps: [morning, park, evening], chartLock: () => null })!.decision).toBe("CAMPUS");
  });
  it("null without a saved plan for the merged run", () => {
    expect(planFreedBus({ ...base, steps: [park, evening], chartLock: () => 945 })).toBeNull();
  });
});
describe("chart lock decision", () => {
  const idle = (busId: number, capacity: number | null, hasDriver = true): Cover => ({ kind: "IDLE", busId, busNumber: String(busId), capacity, hasDriver });
  const run = (busId: number, capacity: number | null, booked: number | null): Cover => ({ kind: "SAME_ROUTE_RUN", tripId: `t${busId}`, busId, busNumber: String(busId), capacity, booked });
  it("counts every seat given (needs_confirmation included by the caller) and releases when one bus fits", () => {
    // 30 riders = 26 chart seats (4 of them needs_confirmation) + 2 leave-early + 2 teachers.
    const d = decideAtChartLock({ riders: 26 + 2 + 2, covers: [idle(9, 32), run(7, 40, 30)] });
    expect(d.status).toBe("RELEASED");
    if (d.status === "RELEASED") {
      expect(d.cover.busId).toBe(9); // 32 − 2 = 30 free
      expect(d.capacityWithoutB).toBe(30 + 8);
    }
  });
  it("prefers the smallest fitting idle bus, then a same-route run", () => {
    const a = decideAtChartLock({ riders: 20, covers: [idle(5, 50), idle(6, 30), run(7, 60, 10)] });
    expect(a.status === "RELEASED" && a.cover.busId).toBe(6);
    const b = decideAtChartLock({ riders: 20, covers: [run(7, 60, 10)] });
    expect(b.status === "RELEASED" && b.cover.kind).toBe("SAME_ROUTE_RUN");
  });
  it("CALLED when short by the 2 spare seats", () => {
    const d = decideAtChartLock({ riders: 31, covers: [idle(9, 32)] });
    expect(d).toMatchObject({ status: "CALLED", reason: "SHORT", capacityWithoutB: 30 });
  });
  it("CALLED when the riders only fit across several buses", () => {
    const d = decideAtChartLock({ riders: 30, covers: [idle(9, 20), run(7, 40, 20)] });
    expect(d).toMatchObject({ status: "CALLED", reason: "NO_SINGLE_BUS", capacityWithoutB: 36 });
  });
  it("CALLED when data is missing", () => {
    expect(decideAtChartLock({ riders: null, covers: [idle(9, 50)] })).toMatchObject({ status: "CALLED", reason: "NO_DATA" });
    expect(decideAtChartLock({ riders: 5, covers: [idle(9, null), run(7, 40, null), idle(8, 50, false)] })).toMatchObject({ status: "CALLED", reason: "SHORT", capacityWithoutB: 0 });
    expect(decideAtChartLock({ riders: 0, covers: [] })).toMatchObject({ status: "CALLED" });
  });
});
describe("plan tails after the decision", () => {
  const standby: PlanStep[] = [
    { seq: 1, kind: "EMPTY", from: "depot:H", to: "depot:H", start: 420, end: 480 },
    { seq: 2, kind: "PARK", from: "depot:H", to: "depot:H", start: 480, end: 945 },
    { seq: 3, kind: "EMPTY", from: "depot:H", to: "campus:C", start: 945, end: 985 },
    { seq: 4, kind: "RUN", from: "campus:C", to: "depot:H", start: 975, end: 1035, tripId: "t-pm" },
  ];
  it("CALLED: leaves the depot now", () => {
    expect(calledTail(standby, "t-pm", 950, 40)).toEqual({ fromSeq: 3, steps: [{ kind: "EMPTY", from: "depot:H", to: "campus:C", start: 950, end: 990, tripId: undefined, routeId: undefined, shiftId: undefined }, { kind: "RUN", from: "campus:C", to: "depot:H", start: 975, end: 1035, tripId: "t-pm" }] });
  });
  it("RELEASED: the drive in and the run go", () => {
    expect(releasedTail(standby, "t-pm", "depot:H", drive)).toEqual({ fromSeq: 3, steps: [] });
  });
});
describe("readiness for a standby bus", () => {
  const parked = [{ kind: "PARK" as const, from: "depot:H", to: "depot:H", start: 480, end: 945 }];
  it("no NOT_THERE before the chart lock", () => {
    expect(readinessOf({ insidePlaces: ["depot:H"], planSteps: parked, from: "campus:C", now: 930, start: 975, gpsFresh: true, standbyUntil: 945 })).toBeNull();
  });
  it("normal rules after the lock or without standby", () => {
    expect(readinessOf({ insidePlaces: ["depot:H"], planSteps: parked, from: "campus:C", now: 950, start: 975, gpsFresh: true, standbyUntil: 945 })).toBe("NOT_THERE");
    expect(readinessOf({ insidePlaces: ["depot:H"], planSteps: parked, from: "campus:C", now: 930, start: 975, gpsFresh: true })).toBe("NOT_THERE");
  });
  it("still reports a bus with no GPS", () => {
    expect(readinessOf({ insidePlaces: [], planSteps: parked, from: "campus:C", now: 930, start: 975, gpsFresh: false, standbyUntil: 945 })).toBe("NO_GPS");
  });
});
describe("notification texts", () => {
  const evening = { name: "Evening Drop", start: 975 };
  it("manager notes for the merge notice / Trips banner", () => {
    expect(freedBusNote("12", "HOME", "Haldwani", null)).toBe("Bus 12 → home depot (not needed today)");
    expect(freedBusNote("12", "STANDBY", "Haldwani", 945)).toBe("Bus 12 → Haldwani depot (standby until the 15:45 chart lock)");
    expect(freedBusNote("12", "CAMPUS", null, null)).toBe("Bus 12 → campus");
  });
  it("crew texts", () => {
    expect(calledCrewMessage("12", "Bhimtal campus", evening)).toBe("Bus 12: come to Bhimtal campus now for the 16:15 Evening Drop");
    expect(releasedCrewMessage("12", "Haldwani", evening, "9")).toBe("Bus 12: not needed for the 16:15 Evening Drop. Bus 9 takes it. Stay at Haldwani depot.");
    expect(freedCrewMessage("12", "STANDBY", "Haldwani", "Bhimtal campus", evening, 945)).toBe("Bus 12: drive to Haldwani depot and wait. At 15:45 you will be told if you are needed at Bhimtal campus for the 16:15 Evening Drop.");
    expect(freedCrewMessage("12", "HOME", "Haldwani", "Bhimtal campus", null, null)).toContain("No more runs");
  });
  it("manager FLEET_STANDBY texts", () => {
    const rel = decideAtChartLock({ riders: 20, covers: [{ kind: "IDLE", busId: 9, busNumber: "9", capacity: 40, hasDriver: true }] });
    expect(standbyManagerMessage(rel, "12", "Haldwani", "Bhimtal campus", evening)).toBe("Bus 12 stays at Haldwani depot: Bus 9 takes the 16:15 Evening Drop (20 riders, 38 seats free on other buses).");
    const call = decideAtChartLock({ riders: 45, covers: [{ kind: "IDLE", busId: 9, busNumber: "9", capacity: 40, hasDriver: true }] });
    expect(standbyManagerMessage(call, "12", "Haldwani", "Bhimtal campus", evening)).toBe("Bus 12 called to Bhimtal campus for the 16:15 Evening Drop (45 riders, only 38 seats free on other buses).");
  });
});

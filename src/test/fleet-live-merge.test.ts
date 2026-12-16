import { describe, expect, it } from "vitest";
import { decideMerge, type LiveRun } from "@/lib/fleet/live-merge";

const r44: LiveRun = { tripId: "t44", busNumber: 50, capacity: 31, onboard: 2, pending: [], aheadStops: ["kgm", "blw", "camp"] };
const r50: LiveRun = { tripId: "t50", busNumber: 4, capacity: 31, onboard: 3, pending: [{ stopId: "blw", count: 1 }], aheadStops: ["kgm", "blw", "camp"] };

describe("incoming merge at a merge stop", () => {
  it("the bus with fewer riders moves into the other when the rest of the route is shared", () => {
    expect(decideMerge(r44, r50)).toEqual({ sourceTripId: "t44", targetTripId: "t50", moving: 2, freeSeatsAfter: 25 });
  });
  it("no merge when riders do not fit the real free seats", () => {
    expect(decideMerge({ ...r44, onboard: 20 }, { ...r50, onboard: 12, capacity: 31 })).toBeNull();
  });
  it("no merge when the bus still has a stop the other does not", () => {
    expect(decideMerge({ ...r44, aheadStops: ["kgm", "x", "camp"] }, { ...r50, aheadStops: ["kgm", "camp"] })?.sourceTripId).toBe("t50");
    expect(decideMerge({ ...r44, aheadStops: ["kgm", "x", "camp"] }, { ...r50, aheadStops: ["kgm", "y", "camp"] })).toBeNull();
  });
  it("counts riders still to pick up on the shared part", () => {
    const busy = { ...r50, onboard: 28, pending: [{ stopId: "blw", count: 2 }] };
    expect(decideMerge(r44, busy)).toBeNull(); // 28 + 2 + 2 > 31
  });
});

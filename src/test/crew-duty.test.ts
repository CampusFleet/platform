import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabaseClient", () => {
  const client = {
    from: () => ({
      select: () => ({
        in: () => ({
          order: async () => ({ data: [] }),
        }),
      }),
    }),
  };
  return { db: client, supabaseAdmin: client };
});

import { orientDutyRouteForShift, type DutyStop, type DutyTrip } from "@/lib/crew/duty";
import type { RunPlan } from "@/lib/trips/run-plan";

const stops: DutyStop[] = [
  { stopId: "stop-outer", order: 1, name: "Outer Stop", latitude: 29.2, longitude: 79.5, arrivalOffsetMinutes: 0 },
  { stopId: "stop-mid", order: 2, name: "Mid Stop", latitude: 29.28, longitude: 79.54, arrivalOffsetMinutes: 20 },
  { stopId: "stop-campus", order: 3, name: "Campus Terminal", latitude: 29.37, longitude: 79.53, arrivalOffsetMinutes: 45 },
];

const commuterRoute: NonNullable<DutyTrip["route"]> = {
  id: "r-1",
  name: "Halduchaur Corridor",
  routeKind: "COMMUTER",
  direction: "HOME_TO_CAMPUS",
  stops,
};

describe("orientDutyRouteForShift", () => {
  const known = new Map(stops.map((s) => [s.stopId, s]));

  it("keeps Outer -> Campus order for morning HOME_TO_CAMPUS shifts", () => {
    const res = orientDutyRouteForShift(commuterRoute, "HOME_TO_CAMPUS", undefined, known);
    expect(res?.direction).toBe("HOME_TO_CAMPUS");
    expect(res?.stops.map((s) => `${s.stopId}:${s.order}`)).toEqual([
      "stop-outer:1",
      "stop-mid:2",
      "stop-campus:3",
    ]);
  });

  it("reverses stops so Campus Terminal is first on evening CAMPUS_TO_HOME commuter runs", () => {
    const res = orientDutyRouteForShift(commuterRoute, "CAMPUS_TO_HOME", undefined, known);
    expect(res?.direction).toBe("CAMPUS_TO_HOME");
    expect(res?.stops.map((s) => `${s.stopId}:${s.order}`)).toEqual([
      "stop-campus:1",
      "stop-mid:2",
      "stop-outer:3",
    ]);
  });

  it("keeps Campus Terminal at index 0 for consolidated evening combined plans", () => {
    const plan: RunPlan = {
      status: "ACTIVE",
      riders: new Map([
        ["stop-mid", 5],
        ["stop-outer", 3],
      ]),
      skipped: new Set(),
      totalRiders: 8,
      consolidated: true,
      sequence: ["stop-mid", "stop-outer"],
    };
    const res = orientDutyRouteForShift(commuterRoute, "CAMPUS_TO_HOME", plan, known);
    expect(res?.name).toBe("Halduchaur Corridor (combined)");
    expect(res?.direction).toBe("CAMPUS_TO_HOME");
    expect(res?.stops.map((s) => `${s.stopId}:${s.riders ?? "origin"}`)).toEqual([
      "stop-campus:origin",
      "stop-mid:5",
      "stop-outer:3",
    ]);
  });

  it("never flips INTER_CAMPUS shuttle stops regardless of shift direction", () => {
    const interRoute: NonNullable<DutyTrip["route"]> = {
      id: "r-ic",
      name: "Bhimtal <-> Haldwani Shuttle",
      routeKind: "INTER_CAMPUS",
      direction: "CAMPUS_TO_CAMPUS",
      stops,
    };
    const res = orientDutyRouteForShift(interRoute, "CAMPUS_TO_HOME", undefined, known);
    expect(res?.stops.map((s) => s.stopId)).toEqual(["stop-outer", "stop-mid", "stop-campus"]);
  });
});

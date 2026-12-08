import { describe, expect, it } from "vitest";
import { rideTimes } from "@/lib/students/ride-times";

const stops = [
  { id: "a", name: "A", latitude: 0, longitude: 0, order: 1, plannedTime: "07:15" },
  { id: "b", name: "B", latitude: 0, longitude: 0, order: 2, plannedTime: "07:30" },
  { id: "c", name: "Campus", latitude: 0, longitude: 0, order: 3, plannedTime: "08:05" },
];

describe("rideTimes", () => {
  it("inbound: reaches campus at the last stop's time", () => {
    const t = rideTimes({ departureTime: "07:15", arrivalTime: "08:30", direction: "HOME_TO_CAMPUS", stops, myStopId: "b" });
    expect(t).toMatchObject({ departs: "07:15", atMyStop: "07:30", reachLabel: "Reaches campus", reaches: "08:05", rideMinutes: 35, estimated: false });
  });
  it("adds the live delay to estimates", () => {
    const t = rideTimes({ departureTime: "07:15", arrivalTime: null, direction: "HOME_TO_CAMPUS", stops, myStopId: "b" }, 10);
    expect(t).toMatchObject({ atMyStop: "07:40", reaches: "08:15", estimated: true });
  });
  it("falls back to the shift end time when stop times are missing", () => {
    const bare = stops.map((s) => ({ ...s, plannedTime: null }));
    expect(rideTimes({ departureTime: "07:15", arrivalTime: "08:30", direction: "HOME_TO_CAMPUS", stops: bare, myStopId: "b" }).reaches).toBe("08:30");
  });
  it("outbound: reaches your stop", () => {
    const t = rideTimes({ departureTime: "16:00", arrivalTime: "17:00", direction: "CAMPUS_TO_HOME", stops, myStopId: "b" });
    expect(t).toMatchObject({ reachLabel: "Reaches your stop", reaches: "07:30" });
  });
});

import { etaKey, offsetsFromLegs } from "@/lib/routes/stop-eta";
describe("stop ETA estimates", () => {
  it("adds road minutes plus one minute per stop", () => {
    expect(offsetsFromLegs([10, 4.4, 20])).toEqual([0, 11, 16, 37]);
  });
  it("cache key changes when stops change", () => {
    const a = [{ id: "s1", latitude: 29.1, longitude: 79.5 }, { id: "s2", latitude: 29.2, longitude: 79.6 }];
    expect(etaKey("r", a)).toBe(etaKey("r", a.map((s) => ({ ...s }))));
    expect(etaKey("r", a)).not.toBe(etaKey("r", [a[0], { ...a[1], latitude: 29.3 }]));
  });
  it("marks the arrival estimated when a stop time was estimated", async () => {
    const { rideTimes } = await import("@/lib/students/ride-times");
    const stops = [
      { id: "a", name: "A", latitude: 0, longitude: 0, order: 1, plannedTime: "07:15" },
      { id: "c", name: "C", latitude: 0, longitude: 0, order: 2, plannedTime: "07:55", estimatedTime: true },
    ];
    expect(rideTimes({ departureTime: "07:15", arrivalTime: null, direction: "HOME_TO_CAMPUS", stops, myStopId: "a" }).estimated).toBe(true);
  });
});

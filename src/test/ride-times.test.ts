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

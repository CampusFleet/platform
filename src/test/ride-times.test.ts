import { describe, expect, it } from "vitest";
import { formatRideDateLabel, isRideEnded, resolveRideStatus, rideTimes } from "@/lib/students/ride-times";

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

describe("isRideEnded / resolveRideStatus", () => {
  const istMs = (iso: string) => new Date(`${iso}+05:30`).getTime();
  const morning = { tripDate: "2026-12-16", departureTime: "07:15", arrivalTime: "08:45" };

  it("false before end time, true at/after end time on same day IST", () => {
    expect(isRideEnded(morning, istMs("2026-12-16T08:44:59"))).toBe(false);
    expect(isRideEnded(morning, istMs("2026-12-16T08:45:00"))).toBe(true);
    expect(isRideEnded(morning, istMs("2026-12-16T10:59:00"))).toBe(true);
  });

  it("handles past and future dates", () => {
    expect(isRideEnded(morning, istMs("2026-12-17T01:00:00"))).toBe(true);
    expect(isRideEnded(morning, istMs("2026-12-15T23:59:00"))).toBe(false);
  });

  it("resolves SCHEDULED/DELAYED to COMPLETED when past shift end or reservation is ABSENT", () => {
    expect(resolveRideStatus("SCHEDULED", morning, "ASSIGNED", istMs("2026-12-16T10:59:00"))).toBe("COMPLETED");
    expect(resolveRideStatus("DELAYED", morning, "ASSIGNED", istMs("2026-12-16T10:59:00"))).toBe("COMPLETED");
    expect(resolveRideStatus("SCHEDULED", morning, "ABSENT", istMs("2026-12-16T08:00:00"))).toBe("COMPLETED");
    expect(resolveRideStatus("SCHEDULED", morning, "ASSIGNED", istMs("2026-12-16T08:00:00"))).toBe("SCHEDULED");
    expect(resolveRideStatus("IN_PROGRESS", morning, "ASSIGNED", istMs("2026-12-16T09:10:00"))).toBe("IN_PROGRESS");
    expect(resolveRideStatus("CANCELLED", morning, "ABSENT", istMs("2026-12-16T10:59:00"))).toBe("CANCELLED");
  });
});

describe("formatRideDateLabel", () => {
  const istMs = (iso: string) => new Date(`${iso}+05:30`).getTime();
  const now = istMs("2026-12-19T00:05:00"); // 12:05 AM IST on Dec 19

  it("returns null for missing or malformed dates", () => {
    expect(formatRideDateLabel(null, now)).toBeNull();
    expect(formatRideDateLabel("", now)).toBeNull();
    expect(formatRideDateLabel("invalid-date", now)).toBeNull();
    expect(formatRideDateLabel("2026-02-30", now)).toBeNull();
  });

  it("returns deterministic short date before hydration (nowMs = null)", () => {
    expect(formatRideDateLabel("2026-12-19", null)).toBe("19 Dec");
  });

  it("formats Today, Tomorrow, Yesterday, near weekdays with date, and distant/cross-year dates", () => {
    expect(formatRideDateLabel("2026-12-19", now)).toBe("Today");
    expect(formatRideDateLabel("2026-12-20", now)).toBe("Tomorrow");
    expect(formatRideDateLabel("2026-12-18", now)).toBe("Yesterday");
    expect(formatRideDateLabel("2026-12-23", now)).toBe("Wednesday, 23 Dec");
    expect(formatRideDateLabel("2026-12-29", now)).toBe("29 Dec");
    expect(formatRideDateLabel("2026-12-10", now)).toBe("10 Dec");
    expect(formatRideDateLabel("2027-01-05", now)).toBe("5 Jan 2027");
  });

  it("handles IST midnight rollover correctly vs UTC date", () => {
    // 2026-12-19 00:10 IST is still 2026-12-18 18:40 UTC
    expect(formatRideDateLabel("2026-12-19", new Date("2026-12-18T18:40:00Z").getTime())).toBe("Today");
  });
});

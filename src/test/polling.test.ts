import { describe, expect, it } from "vitest";
import {
  RIDE_ENDED_JITTER_MS,
  RIDE_ENDED_POLL_MS,
  notificationBellDelayMs,
  rideLiveDelayMs,
  roamingDelayMs,
  withJitter,
} from "@/lib/client/polling";

const minRand = () => 0;
const maxRand = () => 1 - Number.EPSILON;

describe("withJitter", () => {
  it("adds bounded non-negative jitter", () => {
    expect(withJitter(10_000, 5_000, minRand)).toBe(10_000);
    expect(withJitter(10_000, 5_000, maxRand)).toBe(14_999);
    expect(withJitter(10_000, 5_000, () => -1)).toBe(10_000);
    expect(withJitter(10_000, -100, () => 0.5)).toBe(10_000);
  });
});

describe("rideLiveDelayMs", () => {
  it("polls every 5 min (+ up to 30 s jitter) for ended, cancelled, or no ride", () => {
    for (const status of ["COMPLETED", "CANCELLED", "NO_RIDE"] as const) {
      for (const variant of ["commute", "radar"] as const) {
        expect(rideLiveDelayMs({ status, bus: null }, variant, minRand)).toBe(RIDE_ENDED_POLL_MS);
        expect(rideLiveDelayMs({ status, bus: null }, variant, maxRand)).toBe(
          RIDE_ENDED_POLL_MS + RIDE_ENDED_JITTER_MS - 1
        );
      }
    }
  });

  it("keeps fast polling when trip is IN_PROGRESS or GPS is fresh (<= 180 s)", () => {
    expect(rideLiveDelayMs({ status: "IN_PROGRESS", bus: null }, "commute", minRand)).toBe(15_000);
    expect(rideLiveDelayMs({ status: "IN_PROGRESS", bus: null }, "commute", maxRand)).toBe(17_999);
    expect(rideLiveDelayMs({ status: "IN_PROGRESS", bus: null }, "radar", minRand)).toBe(12_000);
    expect(rideLiveDelayMs({ status: "IN_PROGRESS", bus: null }, "radar", maxRand)).toBe(14_999);

    const freshBus = { latitude: 29.2, longitude: 79.5, speedKmh: 20, headingDeg: 0, ageSeconds: 180 };
    expect(rideLiveDelayMs({ status: "SCHEDULED", bus: freshBus }, "commute", minRand)).toBe(15_000);
    expect(rideLiveDelayMs({ status: "DELAYED", bus: freshBus }, "radar", minRand)).toBe(12_000);
  });

  it("slows down when scheduled/delayed without fresh GPS", () => {
    const staleBus = { latitude: 29.2, longitude: 79.5, speedKmh: 0, headingDeg: 0, ageSeconds: 181 };
    for (const live of [
      null,
      { status: "SCHEDULED" as const, bus: null },
      { status: "DELAYED" as const, bus: staleBus },
    ]) {
      expect(rideLiveDelayMs(live, "commute", minRand)).toBe(45_000);
      expect(rideLiveDelayMs(live, "commute", maxRand)).toBe(59_999);
      expect(rideLiveDelayMs(live, "radar", minRand)).toBe(25_000);
      expect(rideLiveDelayMs(live, "radar", maxRand)).toBe(29_999);
    }
  });
});

describe("roamingDelayMs", () => {
  it("slows to 60–90 s when no booking, ONBOARD_CONFIRMED, or trip ended/cancelled", () => {
    for (const state of [
      { hasActiveBooking: false },
      { hasActiveBooking: true, tripStatus: "COMPLETED", roamingStatus: "ROAMING" },
      { hasActiveBooking: true, tripStatus: "CANCELLED", roamingStatus: "CONFIRMED" },
      { hasActiveBooking: true, tripStatus: "IN_PROGRESS", roamingStatus: "ONBOARD_CONFIRMED" },
    ]) {
      expect(roamingDelayMs(state, minRand)).toBe(60_000);
      expect(roamingDelayMs(state, maxRand)).toBe(89_999);
    }
  });

  it("keeps 25–30 s while CONFIRMED or ROAMING on an active trip", () => {
    for (const state of [
      { hasActiveBooking: true, tripStatus: "SCHEDULED", roamingStatus: "CONFIRMED" },
      { hasActiveBooking: true, tripStatus: "IN_PROGRESS", roamingStatus: "ROAMING" },
      { hasActiveBooking: true, tripStatus: "DELAYED", roamingStatus: "RUNNING_TO_BUS" },
    ]) {
      expect(roamingDelayMs(state, minRand)).toBe(25_000);
      expect(roamingDelayMs(state, maxRand)).toBe(29_999);
    }
  });
});

describe("notificationBellDelayMs", () => {
  it("uses 120–140 s when Web Push is subscribed and 60–70 s without push", () => {
    expect(notificationBellDelayMs(true, minRand)).toBe(120_000);
    expect(notificationBellDelayMs(true, maxRand)).toBe(139_999);
    expect(notificationBellDelayMs(false, minRand)).toBe(60_000);
    expect(notificationBellDelayMs(false, maxRand)).toBe(69_999);
  });
});

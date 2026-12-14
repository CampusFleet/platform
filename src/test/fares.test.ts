import { describe, expect, it } from "vitest";
import { computeFare, formatRupees, rupeesToPaise, stopDistancesToCampus } from "@/lib/fares/fare";

const rates = { basePaise: 1000, perKmPaise: 800, minPaise: 2000, roundToPaise: 500 };

describe("computeFare (same formula as SQL fare_for)", () => {
  it("adds base and per-km, then rounds up to ₹5", () => {
    // 1000 + 12.345 × 800 = 10876 → 11000 (the migration test gets the same value)
    expect(computeFare(12345, rates)).toBe(11000);
  });
  it("does not round an exact multiple up a step", () => {
    expect(computeFare(5000, { ...rates, basePaise: 1000, perKmPaise: 800 })).toBe(5000);
  });
  it("applies the minimum fare", () => {
    expect(computeFare(100, rates)).toBe(2000);
  });
  it("returns null when the distance is unknown", () => {
    expect(computeFare(null, rates)).toBeNull();
    expect(computeFare(undefined, rates)).toBeNull();
    expect(computeFare(Number.NaN, rates)).toBeNull();
  });
  it("treats a round step below 1 paisa as 1", () => {
    expect(computeFare(1000, { basePaise: 0, perKmPaise: 333, minPaise: 0, roundToPaise: 0 })).toBe(333);
  });
});

describe("money helpers", () => {
  it("formats rupees", () => {
    expect(formatRupees(11000)).toBe("₹110");
    expect(formatRupees(4550)).toBe("₹45.50");
  });
  it("parses rupees into paise", () => {
    expect(rupeesToPaise("12.5")).toBe(1250);
    expect(rupeesToPaise(8)).toBe(800);
    expect(rupeesToPaise("-1")).toBeNull();
    expect(rupeesToPaise("abc")).toBeNull();
  });
});

describe("stopDistancesToCampus", () => {
  it("sums the legs after each stop when the campus is at the end", () => {
    // s0 -2km- s1 -3km- s2 -1.5km- campus
    expect(stopDistancesToCampus([2, 3, 1.5], 3, true)).toEqual([6500, 4500, 1500]);
  });
  it("sums the legs before each stop when the campus is at the start", () => {
    // campus -1.5km- s0 -3km- s1 -2km- s2
    expect(stopDistancesToCampus([1.5, 3, 2], 3, false)).toEqual([1500, 4500, 6500]);
  });
  it("rejects a leg count that does not match the stops", () => {
    expect(() => stopDistancesToCampus([1, 2], 3, true)).toThrow();
  });
});

import { fareInput } from "@/lib/fares/settings";
describe("fare settings input", () => {
  const ok = { campusId: "c1", subscriptionEnabled: true, perTripEnabled: true, baseRupees: 10, perKmRupees: 8, minRupees: 20, roundToRupees: 5 };
  it("accepts a normal setting", () => expect(fareInput.safeParse(ok).success).toBe(true));
  it("refuses both ways to pay off", () => expect(fareInput.safeParse({ ...ok, subscriptionEnabled: false, perTripEnabled: false }).success).toBe(false));
  it("refuses per trip with no fare", () => expect(fareInput.safeParse({ ...ok, baseRupees: 0, perKmRupees: 0, minRupees: 0 }).success).toBe(false));
  it("refuses negative amounts and round-to below ₹1", () => {
    expect(fareInput.safeParse({ ...ok, perKmRupees: -1 }).success).toBe(false);
    expect(fareInput.safeParse({ ...ok, roundToRupees: 0 }).success).toBe(false);
  });
});

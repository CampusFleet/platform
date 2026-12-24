import { describe, expect, it } from "vitest";
import { aggregateFuelDay, forecastRemainingPaise, fuelAnomaly, median, NO_RUN, NO_ZONE, splitCostByRoute, splitRouteCostByZone, type DayInput } from "@/lib/fuel/daily";
import { resolveFuelBasis } from "@/lib/route-optimizer";

const base: DayInput = {
  day: "2027-01-20",
  bus: { campusId: "A", fuelType: "DIESEL" },
  before: null,
  readings: [],
  events: [],
  plannedKm: null,
  prices: [{ campusId: "A", fuelType: "DIESEL", pricePaisePerL: 9000, effectiveFrom: "2027-01-01" }],
};
const r = (h: number, fuelL: number | null, odometerKm: number | null) => ({ at: `2027-01-20T${String(h).padStart(2, "0")}:00:00+05:30`, fuelL, odometerKm });

describe("aggregateFuelDay", () => {
  it("odometer km, level used and cost from the price list", () => {
    const t = aggregateFuelDay({ ...base, readings: [r(18, 80, 1120), r(7, 100, 1000), r(12, 90, 1060)] });
    expect(t).toEqual({ km: 120, kmSource: "ODOMETER", litresUsed: 20, refuelLitres: 0, dropLitres: 0, kmpl: 6, costPaise: 180000 });
  });
  it("refuel mid-day: used = start − end + refuel; cost at the billed price", () => {
    const t = aggregateFuelDay({
      ...base,
      readings: [r(7, 30, 1000), r(12, 20, 1050), r(13, 70, 1050), r(18, 60, 1100)],
      events: [{ at: r(12, 0, 0).at, kind: "REFUEL", litres: 50, billPaise: 460000 }],
    });
    expect(t).toMatchObject({ km: 100, litresUsed: 20, refuelLitres: 50, kmpl: 5, costPaise: 184000 });
  });
  it("theft drop is not fuel used", () => {
    const t = aggregateFuelDay({ ...base, readings: [r(7, 100, 1000), r(18, 60, 1100)], events: [{ at: r(2, 0, 0).at, kind: "DROP", litres: 20, billPaise: null }] });
    expect(t).toMatchObject({ litresUsed: 20, dropLitres: 20, kmpl: 5 });
  });
  it("missing odometer → planned km (estimated)", () => {
    const t = aggregateFuelDay({ ...base, readings: [r(7, 100, null), r(18, 80, null)], plannedKm: 84 });
    expect(t).toMatchObject({ km: 84, kmSource: "PLANNED", litresUsed: 20, kmpl: 4.2 });
  });
  it("no sensor: km only, no litres, no km/L, no cost", () => {
    const t = aggregateFuelDay({ ...base, readings: [r(7, null, 1000), r(18, null, 1090)] });
    expect(t).toEqual({ km: 90, kmSource: "ODOMETER", litresUsed: null, refuelLitres: 0, dropLitres: 0, kmpl: null, costPaise: null });
  });
  it("uses the last reading before the day as the start", () => {
    const t = aggregateFuelDay({ ...base, before: { at: "2027-01-19T21:00:00+05:30", fuelL: 100, odometerKm: 1000 }, readings: [r(18, 80, 1100)] });
    expect(t).toMatchObject({ km: 100, litresUsed: 20 });
  });
  it("no price set → cost null", () => {
    const t = aggregateFuelDay({ ...base, bus: { campusId: "A", fuelType: "CNG" }, readings: [r(7, 100, 1000), r(18, 80, 1100)] });
    expect(t.costPaise).toBeNull();
  });
  it("odometer going back (reset) and impossible negative use are unknown, not zero", () => {
    const t = aggregateFuelDay({ ...base, readings: [r(7, 50, 5000), r(18, 80, 10)] });
    expect(t).toMatchObject({ km: null, kmSource: null, litresUsed: null, kmpl: null });
  });
});

describe("anomaly", () => {
  const hist = [4, 4.1, 3.9, 4, 4.2, 3.8, 4];
  it("more than 15% below the 30-day median", () => {
    expect(fuelAnomaly(3.3, hist, null)).toMatchObject({ anomaly: true });
    expect(fuelAnomaly(3.5, hist, null)).toEqual({ anomaly: false, reason: null });
    expect(fuelAnomaly(3.3, hist, null).reason).toContain("18% below");
  });
  it("before 7 days of data, against the expected km/L", () => {
    expect(fuelAnomaly(3, [4, 4], 4)).toMatchObject({ anomaly: true });
    expect(fuelAnomaly(3.6, [4, 4], 4)).toMatchObject({ anomaly: false });
    expect(fuelAnomaly(1, [4, 4], null)).toMatchObject({ anomaly: false });
    expect(fuelAnomaly(null, hist, 4)).toMatchObject({ anomaly: false });
  });
  it("median", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe("forecast", () => {
  it("avg daily km × remaining days ÷ median km/L × price", () => {
    expect(forecastRemainingPaise({ avgDailyKm: 100, remainingDays: 10, medianKmpl: 4, pricePaisePerL: 9000 })).toBe(2250000);
  });
  it("unknown inputs give no forecast; month over gives 0", () => {
    expect(forecastRemainingPaise({ avgDailyKm: 100, remainingDays: 10, medianKmpl: null, pricePaisePerL: 9000 })).toBeNull();
    expect(forecastRemainingPaise({ avgDailyKm: 100, remainingDays: 10, medianKmpl: 4, pricePaisePerL: null })).toBeNull();
    expect(forecastRemainingPaise({ avgDailyKm: null, remainingDays: 0, medianKmpl: 4, pricePaisePerL: 9000 })).toBe(0);
  });
});

describe("cost split", () => {
  it("by each day's runs' km share, and per zone by the route's stops", () => {
    const byRoute = splitCostByRoute(
      [
        { busId: 1, day: "2027-01-20", costPaise: 30000 },
        { busId: 2, day: "2027-01-20", costPaise: 5000 },
        { busId: 1, day: "2027-01-21", costPaise: null },
      ],
      [
        { busId: 1, day: "2027-01-20", routeId: "R1", km: 20 },
        { busId: 1, day: "2027-01-20", routeId: "R2", km: 10 },
        { busId: 1, day: "2027-01-20", routeId: "R3", km: null },
      ]
    );
    expect(Object.fromEntries(byRoute)).toEqual({ R1: 20000, R2: 10000, [NO_RUN]: 5000 });
    const byZone = splitRouteCostByZone(byRoute, new Map([["R1", ["Z1", "Z1", "Z2", null]], ["R2", []]]));
    expect(Object.fromEntries(byZone)).toEqual({ Z1: 13333, Z2: 6667, [NO_ZONE]: 10000 });
  });
});

describe("route optimizer fuel basis", () => {
  it("measured values when given, defaults flagged as an estimate", () => {
    expect(resolveFuelBasis({ medianKmpl: 4.4, pricePerLiter: 92.5 })).toEqual({ kmpl: 4.4, pricePerLiter: 92.5, estimated: false });
    expect(resolveFuelBasis({ medianKmpl: null, pricePerLiter: 92.5 })).toEqual({ kmpl: 3.8, pricePerLiter: 92.5, estimated: true });
    expect(resolveFuelBasis(95)).toEqual({ kmpl: 3.8, pricePerLiter: 95, estimated: true });
    expect(resolveFuelBasis()).toEqual({ kmpl: 3.8, pricePerLiter: 90, estimated: true });
  });
});

import { describe, expect, it } from "vitest";
import { istDay, priceOn, refuelCost, rupees, type FuelPrice } from "@/lib/fuel/cost";

const prices: FuelPrice[] = [
  { campusId: "A", fuelType: "DIESEL", pricePaisePerL: 9000, effectiveFrom: "2027-01-01" },
  { campusId: "A", fuelType: "DIESEL", pricePaisePerL: 9250, effectiveFrom: "2027-01-15" },
  { campusId: "A", fuelType: "CNG", pricePaisePerL: 8000, effectiveFrom: "2027-01-01" },
  { campusId: "B", fuelType: "DIESEL", pricePaisePerL: 9500, effectiveFrom: "2027-01-01" },
];
const bus = { campusId: "A", fuelType: "DIESEL" };

describe("price in effect", () => {
  it("picks the latest price from on or before the day", () => {
    expect(priceOn(prices, "A", "DIESEL", "2027-01-14")?.pricePaisePerL).toBe(9000);
    expect(priceOn(prices, "A", "DIESEL", "2027-01-15")?.pricePaisePerL).toBe(9250);
    expect(priceOn(prices, "A", "DIESEL", "2027-03-01")?.pricePaisePerL).toBe(9250);
  });
  it("none before the first date, other campus or fuel type, or unknown bus settings", () => {
    expect(priceOn(prices, "A", "DIESEL", "2026-12-31")).toBeNull();
    expect(priceOn(prices, "B", "CNG", "2027-01-20")).toBeNull();
    expect(priceOn(prices, null, "DIESEL", "2027-01-20")).toBeNull();
    expect(priceOn(prices, "A", null, "2027-01-20")).toBeNull();
  });
  it("uses the IST day of the refuel (00:30 IST on the 15th is still 14th in UTC)", () => {
    expect(istDay("2027-01-14T19:00:00Z")).toBe("2027-01-15");
    expect(refuelCost({ ...bus, at: "2027-01-14T19:00:00Z", litres: 10, billPaise: null }, prices)).toBe(92500);
    expect(refuelCost({ ...bus, at: "2027-01-14T18:00:00Z", litres: 10, billPaise: null }, prices)).toBe(90000);
  });
});

describe("refuelCost", () => {
  it("bill amount wins", () => {
    expect(refuelCost({ ...bus, at: "2027-01-20T05:00:00Z", litres: 50, billPaise: 470000 }, prices)).toBe(470000);
  });
  it("litres × price when no bill", () => {
    expect(refuelCost({ ...bus, at: "2027-01-20T05:00:00Z", litres: 50.5, billPaise: null }, prices)).toBe(467125);
  });
  it("null when there is no price or no litres (Price not set)", () => {
    expect(refuelCost({ campusId: "A", fuelType: "PETROL", at: "2027-01-20T05:00:00Z", litres: 50, billPaise: null }, prices)).toBeNull();
    expect(refuelCost({ ...bus, at: "2027-01-20T05:00:00Z", litres: null, billPaise: null }, prices)).toBeNull();
  });
  it("formats rupees", () => {
    expect(rupees(467125)).toBe("₹4,671.25");
    expect(rupees(470000)).toBe("₹4,700");
    expect(rupees(null)).toBeNull();
  });
});

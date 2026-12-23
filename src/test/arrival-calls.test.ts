import { describe, expect, it } from "vitest";
import { arrivalLevel, displayMinutes, haversineKm, minutesToStopsAhead, planningKmh } from "@/lib/boarding/arrival-call-rules";

// Stops ~1 km apart going north (0.009° latitude ≈ 1 km).
const stop = (i: number) => ({ id: `s${i}`, name: `Stop ${i}`, latitude: 28.6 + i * 0.009, longitude: 77.2 });
const stops = [stop(0), stop(1), stop(2), stop(3)];

describe("arrival reminder rules", () => {
  it("measures distance", () => {
    expect(haversineKm(stop(0), stop(1))).toBeCloseTo(1.0, 1);
  });
  it("plans with GPS speed only while moving", () => {
    expect(planningKmh(0)).toBe(22);
    expect(planningKmh(null)).toBe(22);
    expect(planningKmh(30)).toBe(30);
    expect(planningKmh(90)).toBe(50);
  });
  it("only counts stops after the last stop reached", () => {
    const ahead = minutesToStopsAhead(stops, 1, { latitude: stop(1).latitude, longitude: 77.2, speedKmh: 0 });
    expect(ahead.map((a) => a.stopId)).toEqual(["s2", "s3"]);
    // 1 km × 1.35 at 22 km/h ≈ 3.7 min to the next stop; the one after adds a leg + 1 min dwell.
    expect(ahead[0].minutes).toBeGreaterThan(3);
    expect(ahead[0].minutes).toBeLessThan(4.5);
    expect(ahead[1].minutes).toBeGreaterThan(ahead[0].minutes + 3);
  });
  it("uses route offsets between stops when known", () => {
    const ahead = minutesToStopsAhead(stops, 0, { ...stop(1), speedKmh: 0 }, [0, 4, 12, 20]);
    expect(ahead[0].minutes).toBe(0);
    expect(ahead[1].minutes).toBe(8);
    expect(ahead[2].minutes).toBe(16);
  });
  it("has nothing ahead after the last stop", () => {
    expect(minutesToStopsAhead(stops, 3, { ...stop(3) })).toEqual([]);
  });
  it("picks the 10-minute notice, then the 5-minute call", () => {
    expect(arrivalLevel(14)).toBeNull();
    expect(arrivalLevel(10.4)).toBe("notice");
    expect(arrivalLevel(7)).toBe("notice");
    expect(arrivalLevel(5.4)).toBe("call");
    expect(arrivalLevel(0)).toBe("call");
    expect(arrivalLevel(Number.NaN)).toBeNull();
    expect(displayMinutes(0.2)).toBe(1);
    expect(displayMinutes(4.6)).toBe(5);
  });
});

import { describe, expect, it } from "vitest";
import { busSeatList, parseSeatMap, seatsFromMap, templateSeatMap, type SeatMap } from "@/lib/seat-map";
import { allocateSeatWithPreferences } from "@/lib/seat-allocation-engine";
import { generateSeatLayout, getTeacherStartingSeats } from "@/lib/utils";
import type { Bus } from "@/lib/types";
const BUS4: SeatMap = { v: 1, layout: "2x2", rows: 8, backBench: true, removed: ["1C", "1D"] };
describe("seat map", () => {
  it("Bus 4: 2+2, no 1C/1D at the door, back bench of 5 = 31 seats", () => {
    const seats = seatsFromMap(BUS4);
    expect(seats).toHaveLength(31);
    expect(seats.slice(0, 6)).toEqual(["1A", "1B", "2A", "2B", "2C", "2D"]);
    expect(seats).not.toContain("1C");
    expect(seats.slice(-5)).toEqual(["8A", "8B", "8M", "8C", "8D"]);
  });
  it("teacher seats are the first N real seats, front first (never a removed seat)", () => {
    expect(getTeacherStartingSeats(seatsFromMap(BUS4), 4)).toEqual(["1A", "1B", "2A", "2B"]);
  });
  it("a bus without a map keeps the old generated grid", () => {
    expect(busSeatList({ capacity: 41, seatLayout: "2x2", totalRows: 10 })).toEqual(generateSeatLayout(41, "2x2", 10));
  });
  it("template matches the generated grid", () => {
    const t = templateSeatMap({ capacity: 41, seatLayout: "2x2", totalRows: 10 });
    expect(seatsFromMap(t)).toEqual(generateSeatLayout(41, "2x2", 10));
  });
  it("rejects bad maps", () => {
    expect(parseSeatMap({ v: 1, layout: "9x9", rows: 8, backBench: true, removed: [] })).toBeNull();
    expect(parseSeatMap(null)).toBeNull();
  });
  it("the seating engine never gives a removed seat", () => {
    const bus = { id: 53, capacity: 31, seatLayout: "2x2", totalRows: 8, teacherSeatsCount: 0, seatMap: BUS4 } as unknown as Bus;
    const occupied: string[] = [];
    for (let i = 0; i < 31; i++) {
      const a = allocateSeatWithPreferences({ bus, student: { id: `s${i}`, seatRowPreference: "FRONT" as any }, occupiedSeats: occupied });
      occupied.push(a.allocatedSeat);
    }
    expect(occupied).not.toContain("1C");
    expect(occupied).not.toContain("1D");
    expect(new Set(occupied).size).toBe(31);
  });
});

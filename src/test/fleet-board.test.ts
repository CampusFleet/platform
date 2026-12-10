import { describe, expect, it } from "vitest";
import {
  affectedRoutes,
  assignmentsOf,
  averageCapacity,
  busesNeeded,
  diffAssignments,
  moveBus,
  replacementsOf,
  riderMessage,
  runBusChangeMessage,
} from "@/lib/manager/fleet-board";

const buses = [
  { id: 1, routeId: "A", capacity: 40, status: "ACTIVE" },
  { id: 2, routeId: "B", capacity: 30, status: "ACTIVE" },
  { id: 3, routeId: null, capacity: 32, status: "ACTIVE" },
  { id: 4, routeId: null, capacity: 50, status: "MAINTENANCE" },
];

describe("fleet board", () => {
  it("needs riders × 1.1 ÷ average seats, 0 for no riders, null when seats unknown", () => {
    expect(averageCapacity(buses)).toBe(34); // maintenance bus not counted
    expect(busesNeeded(60, 34)).toBe(2); // 66 / 34
    expect(busesNeeded(30, 34)).toBe(1);
    expect(busesNeeded(0, 34)).toBe(0);
    expect(busesNeeded(10, null)).toBeNull();
    expect(averageCapacity([{ id: 9, routeId: null, capacity: null, status: "ACTIVE" }])).toBeNull();
  });

  it("moves a pool bus onto an empty slot", () => {
    const d = moveBus(assignmentsOf(buses), 3, "A");
    expect(d[3]).toBe("A");
    expect(d[1]).toBe("A");
  });

  it("swaps when dropped on a bus: the other bus takes the old place", () => {
    const d = moveBus(assignmentsOf(buses), 1, "B", 2);
    expect(d).toMatchObject({ 1: "B", 2: "A" });
    const fromPool = moveBus(assignmentsOf(buses), 3, "A", 1);
    expect(fromPool).toMatchObject({ 3: "A", 1: null });
  });

  it("ignores a swap target that is not on the target route", () => {
    const d = moveBus(assignmentsOf(buses), 3, "A", 2);
    expect(d).toMatchObject({ 3: "A", 2: "B" });
  });

  it("lists only real changes and the routes they touch", () => {
    const saved = assignmentsOf(buses);
    const swapped = moveBus(saved, 1, "B", 2);
    const back = moveBus(swapped, 1, "A", 2);
    expect(diffAssignments(saved, back)).toEqual([]);
    const changes = diffAssignments(saved, moveBus(swapped, 3, "C"));
    expect(changes).toEqual([
      { busId: 1, from: "A", to: "B" },
      { busId: 2, from: "B", to: "A" },
      { busId: 3, from: null, to: "C" },
    ]);
    expect(affectedRoutes(changes)).toEqual(["A", "B", "C"]);
  });

  it("writes rider messages with bus numbers only", () => {
    expect(riderMessage("Ganna Center", [7, 4]).message).toBe("From tomorrow, Ganna Center runs on Bus 4 and Bus 7. Check your bus number before boarding.");
    expect(riderMessage("Ganna Center", [3, 1, 2]).message).toContain("Bus 1, Bus 2 and Bus 3");
    expect(riderMessage("Ganna Center", []).message).toContain("no bus is assigned");
    expect(JSON.stringify(riderMessage("R", [1]))).not.toMatch(/trip/i);
  });

  it("pairs a bus dropped on another bus as its replacement, both ways for a swap", () => {
    const saved = assignmentsOf(buses);
    expect(replacementsOf(diffAssignments(saved, moveBus(saved, 3, "A", 1)))).toEqual([{ out: 1, in: 3, route: "A" }]);
    expect(replacementsOf(diffAssignments(saved, moveBus(saved, 1, "B", 2)))).toEqual([
      { out: 1, in: 2, route: "A" },
      { out: 2, in: 1, route: "B" },
    ]);
    // Only added or only removed: no replacement, so today's runs stay.
    expect(replacementsOf(diffAssignments(saved, moveBus(saved, 3, "A")))).toEqual([]);
    expect(replacementsOf(diffAssignments(saved, moveBus(saved, 1, null)))).toEqual([]);
  });

  it("writes run change messages with shift, route and bus numbers only", () => {
    const m = runBusChangeMessage({ routeName: "Ganna Center", shiftName: "Morning Pick-Up", when: "today at 7:45 AM", from: 37, to: 43 });
    expect(m.message).toBe("Ganna Center, Morning Pick-Up today at 7:45 AM now runs on Bus 43 (was Bus 37). Your stop and time stay the same.");
    expect(riderMessage("R", [4], true).message).toMatch(/^From the next run, R runs on Bus 4/);
  });
});

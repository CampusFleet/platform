import { describe, expect, it } from "vitest";
import { dayLabel, groupByRoute, groupByShift, longDate, riderStatusLabel, sortByBus, type DrillRun } from "@/lib/transport-admin/trip-drill";

const run = (p: Partial<DrillRun>): DrillRun => ({
  tripId: "t",
  status: "SCHEDULED",
  bus: { id: 1, number: "37", registrationNo: "UK04", capacity: 40 },
  routeName: "Ganna Center",
  routeId: "r1",
  shiftId: "am",
  shift: { name: "Morning", start: "07:15", end: "08:30", direction: "HOME_TO_CAMPUS" },
  driverName: null,
  conductorName: null,
  riders: { assigned: 10, boarded: 4, absent: 1 },
  ...p,
});

describe("trips drill-down", () => {
  const runs = [
    run({ tripId: "a", shiftId: "pm", shift: { name: "Evening", start: "16:30", end: null, direction: "CAMPUS_TO_HOME" } }),
    run({ tripId: "b" }),
    run({ tripId: "c", routeId: "r2", routeName: "Lamachaur", bus: { id: 2, number: "2", registrationNo: null, capacity: 36 } }),
  ];
  it("lists shifts earliest first with totals", () => {
    const g = groupByShift(runs);
    expect(g.map((x) => x.title)).toEqual(["Morning", "Evening"]);
    expect(g[0]).toMatchObject({ buses: 2, riders: 20, boarded: 8, seats: 76 });
  });
  it("lists routes by name and buses by number", () => {
    const morning = groupByShift(runs)[0].runs;
    expect(groupByRoute(morning).map((x) => x.title)).toEqual(["Ganna Center", "Lamachaur"]);
    expect(sortByBus(morning).map((r) => r.bus?.number)).toEqual(["2", "37"]);
  });
  it("names the day", () => {
    expect(dayLabel("2026-12-15", "2026-12-15")).toBe("Today");
    expect(dayLabel("2026-12-16", "2026-12-15")).toBe("Tomorrow");
    expect(dayLabel("2026-12-14", "2026-12-15")).toBe("Yesterday");
    expect(dayLabel("2026-12-10", "2026-12-15")).toBe("Thursday");
    expect(longDate("2026-12-15")).toBe("15 Dec 2026");
  });
  it("labels rider status", () => {
    expect(riderStatusLabel("BOARDED").label).toBe("Boarded");
    expect(riderStatusLabel("ABSENT").tone).toBe("red");
    expect(riderStatusLabel("ASSIGNED").label).toBe("Booked");
  });
});

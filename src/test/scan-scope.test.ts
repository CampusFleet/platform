import { describe, it, expect } from "vitest";
import {
  busLabel,
  crewScanDecision,
  isLeavingCampusTrip,
  managerScanDecision,
  pickTodaysBooking,
  resolveEffectiveTripDirection,
  type TodaysBooking,
} from "@/lib/attendance/scan-scope";

const b = (o: Partial<TodaysBooking>): TodaysBooking => ({
  tripId: "t1", busId: 1, busNumber: "12", seat: null, tripStatus: "SCHEDULED", startTime: "07:30:00", ...o,
});
const at = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

describe("pickTodaysBooking", () => {
  it("prefers a trip in progress", () => {
    const list = [b({ tripId: "am", startTime: "07:30" }), b({ tripId: "pm", startTime: "16:00", tripStatus: "IN_PROGRESS" })];
    expect(pickTodaysBooking(list, at("08:00"))?.tripId).toBe("pm");
  });
  it("else picks the next scheduled one", () => {
    const list = [b({ tripId: "pm", startTime: "16:00" }), b({ tripId: "am", startTime: "07:30", tripStatus: "COMPLETED" })];
    expect(pickTodaysBooking(list, at("12:00"))?.tripId).toBe("pm");
    const two = [b({ tripId: "pm", startTime: "16:00" }), b({ tripId: "am", startTime: "07:30" })];
    expect(pickTodaysBooking(two, at("07:00"))?.tripId).toBe("am");
    expect(pickTodaysBooking(two, at("12:00"))?.tripId).toBe("pm");
  });
  it("returns null when nothing is scheduled or running", () => {
    expect(pickTodaysBooking([], at("08:00"))).toBeNull();
    expect(pickTodaysBooking([b({ tripStatus: "COMPLETED" }), b({ tripStatus: "CANCELLED" })], at("08:00"))).toBeNull();
  });
});

describe("crewScanDecision", () => {
  it("allows a student booked on the crew's trip", () => {
    const d = crewScanDecision("mine", [b({ tripId: "mine", seat: "4A" })], at("07:00"));
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.booking?.seat).toBe("4A");
  });
  it("rejects a student booked on another bus, naming the bus number only", () => {
    const d = crewScanDecision("mine", [b({ tripId: "other-trip-id", busNumber: "37" })], at("07:00"));
    expect(d).toEqual({ ok: false, code: "WRONG_BUS", message: "This student is booked on Bus 37, not your bus." });
    if (!d.ok) expect(d.message).not.toContain("other-trip-id");
  });
  it("rejects a student with no booking today", () => {
    const d = crewScanDecision("mine", [], at("07:00"));
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.code).toBe("NO_BUS_TODAY");
  });
});

describe("managerScanDecision", () => {
  it("boards on the student's own booking", () => {
    const d = managerScanDecision([b({ tripId: "x", tripStatus: "IN_PROGRESS" })], at("07:45"));
    expect(d.ok && d.booking?.tripId).toBe("x");
  });
  it("returns NO_BUS_TODAY without a booking", () => {
    const d = managerScanDecision([], at("07:45"));
    expect(d).toEqual({ ok: false, code: "NO_BUS_TODAY", message: "No bus booked today for this student." });
  });
  it("narrows to the bus sent by the caller", () => {
    const list = [b({ tripId: "a", busId: 1 }), b({ tripId: "c", busId: 2, startTime: "16:00" })];
    const d = managerScanDecision(list, at("07:00"), 2);
    expect(d.ok && d.booking?.tripId).toBe("c");
  });
});

describe("busLabel", () => {
  it("formats bus numbers", () => {
    expect(busLabel("37")).toBe("Bus 37");
    expect(busLabel("Bus 4")).toBe("Bus 4");
    expect(busLabel(null)).toBe("another bus");
  });
});

describe("resolveEffectiveTripDirection and isLeavingCampusTrip", () => {
  it("uses shift direction for evening Campus -> Home lock even when route has no direction", () => {
    expect(resolveEffectiveTripDirection("CAMPUS_TO_HOME", null)).toBe("CAMPUS_TO_HOME");
    expect(resolveEffectiveTripDirection("CAMPUS_TO_HOME", "HOME_TO_CAMPUS")).toBe("CAMPUS_TO_HOME");
    expect(isLeavingCampusTrip("CAMPUS_TO_HOME", null)).toBe(true);
    expect(isLeavingCampusTrip("HOME_TO_CAMPUS", null)).toBe(false);
    expect(isLeavingCampusTrip(null, null)).toBe(false);
  });
});

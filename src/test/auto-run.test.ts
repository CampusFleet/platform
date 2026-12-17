import { describe, expect, it } from "vitest";
import { endStopIndex, minutesOf, pickPassBooking, pickRunToStart, pickScanBooking, shiftEndMin, shouldEndRun } from "@/lib/trips/auto-run";

const t = (hhmm: string) => minutesOf(hhmm)!;
const morning = { id: "am", status: "SCHEDULED", startMin: t("07:45"), endMin: t("09:00") };
const evening = { id: "pm", status: "SCHEDULED", startMin: t("16:30"), endMin: t("18:00") };

describe("pickRunToStart", () => {
  it("starts a run inside its window only", () => {
    expect(pickRunToStart([morning, evening], t("07:00"))?.id).toBe("am"); // 45 min before
    expect(pickRunToStart([morning, evening], t("06:59"))).toBeNull();
    expect(pickRunToStart([morning, evening], t("09:01"))).toBeNull();
    expect(pickRunToStart([morning, evening], t("16:00"))?.id).toBe("pm");
  });
  it("never starts a second run while one is running, nor a finished one", () => {
    expect(pickRunToStart([{ ...morning, status: "IN_PROGRESS" }, evening], t("16:00"))).toBeNull();
    expect(pickRunToStart([{ ...morning, status: "COMPLETED" }], t("08:00"))).toBeNull();
  });
  it("picks the earliest when two fit", () => {
    const early = { id: "e", status: "SCHEDULED", startMin: t("07:30"), endMin: t("08:30") };
    expect(pickRunToStart([morning, early], t("07:40"))?.id).toBe("e");
  });
  it("uses two hours when the shift has no end", () => {
    expect(shiftEndMin(t("07:45"), null)).toBe(t("09:45"));
    expect(pickRunToStart([{ ...morning, endMin: null }], t("09:30"))?.id).toBe("am");
  });
});

describe("shouldEndRun", () => {
  const base = { startMin: t("07:45"), endMin: t("09:00"), startedAtMs: 0, metersToLastStop: 5000, nowMin: t("08:30") };
  it("keeps a running bus running", () => {
    expect(shouldEndRun({ ...base, recorderOnline: true, offlineSinceMs: null, nowMs: 10 * 60_000 })).toBeNull();
  });
  it("ends when the engine goes off near the last stop", () => {
    expect(shouldEndRun({ ...base, metersToLastStop: 120, recorderOnline: false, offlineSinceMs: 60_000, nowMs: 2 * 60_000 })).toBe("ENGINE_OFF_AT_END");
  });
  it("does not end on a 5-minute 4G drop, ends after 15 minutes offline", () => {
    expect(shouldEndRun({ ...base, recorderOnline: false, offlineSinceMs: 0, nowMs: 5 * 60_000 })).toBeNull();
    expect(shouldEndRun({ ...base, recorderOnline: false, offlineSinceMs: 0, nowMs: 15 * 60_000 })).toBe("OFFLINE");
  });
  it("counts offline time from the start when the bus was off before the run started", () => {
    expect(shouldEndRun({ ...base, startedAtMs: 20 * 60_000, recorderOnline: false, offlineSinceMs: 0, nowMs: 25 * 60_000 })).toBeNull();
  });
  it("ends 90 minutes after the shift", () => {
    expect(shouldEndRun({ ...base, nowMin: t("10:30"), recorderOnline: true, offlineSinceMs: null, nowMs: 0 })).toBe("SHIFT_OVER");
    expect(shouldEndRun({ ...base, nowMin: t("10:29"), recorderOnline: true, offlineSinceMs: null, nowMs: 0 })).toBeNull();
  });
});

describe("pickScanBooking", () => {
  const am = { id: "b1", busId: 4, tripId: "t1", shiftId: "s1", status: "ASSIGNED", startMin: t("07:45"), endMin: t("09:00") };
  const pm = { id: "b2", busId: 4, tripId: null, shiftId: "s2", status: "ASSIGNED", startMin: t("16:30"), endMin: t("18:00") };
  it("picks the booking of the shift happening now", () => {
    expect(pickScanBooking([am, pm], t("07:20"))?.id).toBe("b1");
    expect(pickScanBooking([am, pm], t("16:10"))?.id).toBe("b2");
    expect(pickScanBooking([am, pm], t("11:00"))).toBeNull();
  });
  it("skips cancelled bookings and bookings without a bus", () => {
    expect(pickScanBooking([{ ...am, status: "CANCELLED" }], t("07:50"))).toBeNull();
    expect(pickScanBooking([{ ...am, busId: null }], t("07:50"))).toBeNull();
  });
  it("prefers the shift starting nearest to now when two overlap", () => {
    const early = { ...am, id: "b0", startMin: t("07:00"), endMin: t("08:30") };
    expect(pickScanBooking([early, am], t("07:40"))?.id).toBe("b1");
  });
});

describe("endStopIndex", () => {
  it("is the campus for a morning run and the far end for an evening run on a commuter route", () => {
    expect(endStopIndex(5, "HOME_TO_CAMPUS", "COMMUTER")).toBe(4);
    expect(endStopIndex(5, "CAMPUS_TO_HOME", "COMMUTER")).toBe(0);
    expect(endStopIndex(5, "CAMPUS_TO_HOME", "INTER_CAMPUS")).toBe(4);
    expect(endStopIndex(5, "HOME_TO_CAMPUS", "HOME_TO_CAMPUS")).toBe(4);
    expect(endStopIndex(5, "CAMPUS_TO_HOME", "HOME_TO_CAMPUS")).toBe(0);
    expect(endStopIndex(5, "CAMPUS_TO_HOME", "CAMPUS_TO_HOME")).toBe(4);
    expect(endStopIndex(0, "HOME_TO_CAMPUS", null)).toBe(-1);
  });
});

describe("pickPassBooking", () => {
  const am = { id: "b1", busId: 4, tripId: "t1", shiftId: "s1", status: "ASSIGNED", startMin: t("07:45"), endMin: t("09:00") };
  const pm = { id: "b2", busId: 9, tripId: null, shiftId: "s2", status: "ASSIGNED", startMin: t("16:30"), endMin: t("18:00") };
  it("shows the bus of the shift now, else the next one, else the last one", () => {
    expect(pickPassBooking([am, pm], t("07:20"))?.busId).toBe(4);
    expect(pickPassBooking([am, pm], t("11:00"))?.busId).toBe(9);
    expect(pickPassBooking([am, pm], t("20:00"))?.busId).toBe(9);
    expect(pickPassBooking([{ ...am, status: "CANCELLED" }], t("07:20"))).toBeNull();
  });
});

import { formatTime } from "@/lib/utils";
describe("formatTime", () => {
  it("reads database shift times and never says Invalid Date", () => {
    expect(formatTime("07:15:00")).toBe("7:15 AM");
    expect(formatTime("17:45")).toBe("5:45 PM");
    expect(formatTime("Not set")).toBe("Not set");
  });
});

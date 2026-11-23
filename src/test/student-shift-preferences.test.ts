import { describe, expect, it } from "vitest";

function timeToMinutes(t: string | null): number | null {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  return Number.isFinite(h) ? h * 60 + (Number.isFinite(m) ? m : 0) : null;
}

interface ShiftItem {
  id: string;
  name: string;
  direction: string;
  start_time: string;
  end_time: string;
}

function filterEligibleShifts(params: {
  allShifts: ShiftItem[];
  teacherIncoming: ShiftItem | null;
  teacherOutgoing: ShiftItem | null;
}) {
  const { allShifts, teacherIncoming, teacherOutgoing } = params;
  const incomingShifts = allShifts.filter((s) => s.direction === "HOME_TO_CAMPUS");
  const outgoingShifts = allShifts.filter((s) => s.direction === "CAMPUS_TO_HOME");

  const teacherIncomingMinutes = timeToMinutes(teacherIncoming?.start_time ?? null);
  const eligibleIncoming = teacherIncomingMinutes != null
    ? incomingShifts.filter((s) => {
        const mins = timeToMinutes(s.start_time);
        return mins != null && mins < teacherIncomingMinutes && s.id !== teacherIncoming!.id;
      })
    : [];

  const teacherOutgoingMinutes = timeToMinutes(teacherOutgoing?.start_time ?? null);
  const eligibleOutgoing = teacherOutgoingMinutes != null
    ? outgoingShifts.filter((s) => {
        const mins = timeToMinutes(s.start_time);
        return mins != null && mins > teacherOutgoingMinutes && s.id !== teacherOutgoing!.id;
      })
    : [];

  return { eligibleIncoming, eligibleOutgoing };
}

describe("Student Shift Preferences Eligibility Rules", () => {
  const shifts: ShiftItem[] = [
    { id: "s-in-0", name: "Early Bird Morning", direction: "HOME_TO_CAMPUS", start_time: "06:45:00", end_time: "08:00:00" },
    { id: "s-in-1", name: "Regular Morning", direction: "HOME_TO_CAMPUS", start_time: "07:30:00", end_time: "08:45:00" },
    { id: "s-in-2", name: "Late Morning", direction: "HOME_TO_CAMPUS", start_time: "08:30:00", end_time: "09:45:00" },
    { id: "s-out-1", name: "Afternoon Half-day Drop", direction: "CAMPUS_TO_HOME", start_time: "13:30:00", end_time: "15:00:00" },
    { id: "s-out-2", name: "Standard Evening Drop", direction: "CAMPUS_TO_HOME", start_time: "16:45:00", end_time: "18:15:00" },
    { id: "s-out-3", name: "Late Library Drop", direction: "CAMPUS_TO_HOME", start_time: "19:00:00", end_time: "20:30:00" },
  ];

  it("permits only shifts starting BEFORE teacher incoming for incoming preference", () => {
    const teacherIn = shifts.find((s) => s.id === "s-in-1")!; // 07:30
    const teacherOut = shifts.find((s) => s.id === "s-out-2")!; // 16:45

    const { eligibleIncoming } = filterEligibleShifts({
      allShifts: shifts,
      teacherIncoming: teacherIn,
      teacherOutgoing: teacherOut,
    });

    expect(eligibleIncoming.map((s) => s.id)).toEqual(["s-in-0"]);
    expect(eligibleIncoming.some((s) => s.id === "s-in-2")).toBe(false);
  });

  it("permits only shifts starting AFTER teacher outgoing for outgoing preference", () => {
    const teacherIn = shifts.find((s) => s.id === "s-in-1")!; // 07:30
    const teacherOut = shifts.find((s) => s.id === "s-out-2")!; // 16:45

    const { eligibleOutgoing } = filterEligibleShifts({
      allShifts: shifts,
      teacherIncoming: teacherIn,
      teacherOutgoing: teacherOut,
    });

    expect(eligibleOutgoing.map((s) => s.id)).toEqual(["s-out-3"]);
    expect(eligibleOutgoing.some((s) => s.id === "s-out-1")).toBe(false);
  });

  it("on a half-day schedule (e.g. 13:30 outgoing), later afternoon/evening shifts become eligible", () => {
    const teacherIn = shifts.find((s) => s.id === "s-in-1")!; // 07:30
    const teacherOut = shifts.find((s) => s.id === "s-out-1")!; // 13:30

    const { eligibleOutgoing } = filterEligibleShifts({
      allShifts: shifts,
      teacherIncoming: teacherIn,
      teacherOutgoing: teacherOut,
    });

    expect(eligibleOutgoing.map((s) => s.id)).toEqual(["s-out-2", "s-out-3"]);
  });

  it("returns empty arrays if no earlier incoming or later outgoing shift exists", () => {
    const earliestIn = shifts.find((s) => s.id === "s-in-0")!; // 06:45
    const latestOut = shifts.find((s) => s.id === "s-out-3")!; // 19:00

    const { eligibleIncoming, eligibleOutgoing } = filterEligibleShifts({
      allShifts: shifts,
      teacherIncoming: earliestIn,
      teacherOutgoing: latestOut,
    });

    expect(eligibleIncoming).toHaveLength(0);
    expect(eligibleOutgoing).toHaveLength(0);
  });
});


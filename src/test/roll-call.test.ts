import { describe, it, expect } from "vitest";
import {
  AUTO_REMIND_MINUTES_BEFORE,
  BUS_FIX_MAX_AGE_MS,
  canRemind,
  clampRollCallMinutes,
  distanceMeters,
  headcountWarning,
  inAutoStartWindow,
  isBusCameraVerification,
  judgeInBusLocation,
  remindTargets,
  selectRecipients,
  shouldAutoRemind,
  tallyLine,
  tallyRollCall,
  type TallyRow,
} from "@/lib/boarding/roll-call-rules";

const NOW = Date.parse("2026-12-09T08:00:00Z");
const BUS = { latitude: 28.6139, longitude: 77.209 };
/** Point ~d metres north of BUS. */
const north = (m: number) => ({ latitude: BUS.latitude + m / 111_195, longitude: BUS.longitude });

describe("roll call recipients", () => {
  it("includes checked-in and booked-not-checked-in students, drops cancelled/absent/switched/alighted", () => {
    const r = selectRecipients(
      [
        { studentId: "boarded", status: "BOARDED", roamingStatus: null, onTrip: true },
        { studentId: "roaming", status: "CONFIRMED", roamingStatus: "ROAMING", onTrip: true },
        { studentId: "running", status: "SEAT_SELECTED", roamingStatus: "RUNNING_TO_BUS", onTrip: true },
        { studentId: "booked", status: "ASSIGNED", roamingStatus: null, onTrip: true },
        { studentId: "cancelled", status: "CANCELLED", onTrip: true },
        { studentId: "absent", status: "ABSENT", onTrip: true },
        { studentId: "switched", status: "SWITCHED", onTrip: true },
        { studentId: "alighted", status: "ALIGHTED", onTrip: true },
      ],
      new Set()
    );
    const byId = Object.fromEntries(r.map((x) => [x.studentId, x]));
    expect(Object.keys(byId).sort()).toEqual(["boarded", "booked", "roaming", "running"]);
    expect(byId.boarded.checkedIn).toBe(true);
    expect(byId.roaming.checkedIn).toBe(true);
    expect(byId.running.checkedIn).toBe(true);
    expect(byId.booked.checkedIn).toBe(false);
    expect(r.every((x) => x.answer === "NO_REPLY")).toBe(true);
  });

  it("pre-answers IN_BUS for students confirmed by the bus camera", () => {
    const r = selectRecipients([{ studentId: "s1", status: "BOARDED", onTrip: true }, { studentId: "s2", status: "ASSIGNED", onTrip: true }], new Set(["s1"]));
    expect(r.find((x) => x.studentId === "s1")).toMatchObject({ answer: "IN_BUS", source: "BUS_CAMERA", checkedIn: true });
    expect(r.find((x) => x.studentId === "s2")).toMatchObject({ answer: "NO_REPLY", source: null });
  });

  it("one entry per student; a reservation naming the trip wins over a loose one", () => {
    const r = selectRecipients(
      [
        { studentId: "s1", status: "ASSIGNED", onTrip: false },
        { studentId: "s1", status: "BOARDED", onTrip: true },
      ],
      new Set()
    );
    expect(r).toHaveLength(1);
    expect(r[0].checkedIn).toBe(true);
  });

  it("recognises bus camera verifications only", () => {
    expect(isBusCameraVerification("Bus camera CH2")).toBe(true);
    expect(isBusCameraVerification("bus camera ch1")).toBe(true);
    expect(isBusCameraVerification("Vikram Conductor")).toBe(false);
    expect(isBusCameraVerification(null)).toBe(false);
  });
});

describe("location check for “I'm in the bus”", () => {
  const fresh = { ...BUS, at: new Date(NOW - 60_000).toISOString() };
  it("distance helper is close to real metres", () => {
    expect(Math.round(distanceMeters(BUS, north(100)))).toBeGreaterThanOrEqual(99);
    expect(Math.round(distanceMeters(BUS, north(100)))).toBeLessThanOrEqual(101);
  });
  it("within 50 m of a fresh fix → true", () => {
    expect(judgeInBusLocation(north(30), fresh, NOW)).toEqual({ locationOk: true, distanceM: 30 });
  });
  it("farther than 50 m → false (says in bus, far away)", () => {
    const r = judgeInBusLocation(north(400), fresh, NOW);
    expect(r.locationOk).toBe(false);
    expect(r.distanceM).toBeGreaterThan(350);
  });
  it("no phone location → null", () => {
    expect(judgeInBusLocation(null, fresh, NOW)).toEqual({ locationOk: null, distanceM: null });
    expect(judgeInBusLocation({ latitude: NaN, longitude: 1 }, fresh, NOW).locationOk).toBeNull();
  });
  it("bus fix older than 3 min or missing → null", () => {
    expect(judgeInBusLocation(north(10), { ...BUS, at: new Date(NOW - BUS_FIX_MAX_AGE_MS - 1000).toISOString() }, NOW).locationOk).toBeNull();
    expect(judgeInBusLocation(north(10), null, NOW).locationOk).toBeNull();
    expect(judgeInBusLocation(north(10), { ...BUS, at: null }, NOW).locationOk).toBeNull();
  });
});

describe("rounds and timing", () => {
  it("allows one reminder (2 rounds max)", () => {
    expect(canRemind(1)).toBe(true);
    expect(canRemind(2)).toBe(false);
    expect(canRemind(3)).toBe(false);
  });
  it("reminds only No reply and Coming", () => {
    expect(
      remindTargets([
        { studentId: "a", answer: "NO_REPLY" },
        { studentId: "b", answer: "COMING" },
        { studentId: "c", answer: "IN_BUS" },
        { studentId: "d", answer: "NOT_COMING" },
      ])
    ).toEqual(["a", "b"]);
  });
  it("auto start window: shift start − N ≤ now < shift start", () => {
    const start = 8 * 60; // 08:00
    expect(inAutoStartWindow(start, start - 6, 5)).toBe(false);
    expect(inAutoStartWindow(start, start - 5, 5)).toBe(true);
    expect(inAutoStartWindow(start, start - 1, 5)).toBe(true);
    expect(inAutoStartWindow(start, start, 5)).toBe(false);
  });
  it("auto remind once at 2 min before, only if the first call is at least a minute old", () => {
    const start = 8 * 60;
    const startedAt = NOW - 3 * 60_000;
    expect(shouldAutoRemind(start, start - AUTO_REMIND_MINUTES_BEFORE - 1, 1, startedAt, NOW)).toBe(false);
    expect(shouldAutoRemind(start, start - AUTO_REMIND_MINUTES_BEFORE, 1, startedAt, NOW)).toBe(true);
    expect(shouldAutoRemind(start, start - 1, 2, startedAt, NOW)).toBe(false);
    expect(shouldAutoRemind(start, start, 1, startedAt, NOW)).toBe(false);
    expect(shouldAutoRemind(start, start - 2, 1, NOW - 10_000, NOW)).toBe(false);
  });
  it("clamps the minutes setting to 1–30 with default 5", () => {
    expect(clampRollCallMinutes(undefined)).toBe(5);
    expect(clampRollCallMinutes("abc")).toBe(5);
    expect(clampRollCallMinutes(0)).toBe(1);
    expect(clampRollCallMinutes(99)).toBe(30);
    expect(clampRollCallMinutes(7.4)).toBe(7);
  });
});

describe("tally", () => {
  const row = (studentId: string, answer: TallyRow["answer"], extra: Partial<TallyRow> = {}): TallyRow => ({
    studentId,
    name: studentId.toUpperCase(),
    phone: null,
    answer,
    answeredAt: null,
    etaAt: null,
    locationOk: null,
    distanceM: null,
    source: null,
    checkedIn: true,
    ...extra,
  });
  const rows = [
    row("b", "IN_BUS", { locationOk: true }),
    row("a", "IN_BUS", { locationOk: false, distanceM: 420 }),
    row("c", "IN_BUS", { checkedIn: false }),
    row("d", "COMING"),
    row("e", "NOT_COMING"),
    row("f", "NO_REPLY"),
    row("g", "NO_REPLY"),
  ];

  it("counts and names per bucket, sorted by name", () => {
    const t = tallyRollCall(rows, null, NOW);
    expect(t.counts).toEqual({ IN_BUS: 3, COMING: 1, NOT_COMING: 1, NO_REPLY: 2, total: 7 });
    expect(t.buckets.IN_BUS.map((r) => r.studentId)).toEqual(["a", "b", "c"]);
    expect(tallyLine(t.counts)).toBe("In bus 3 · Coming 1 · Not coming 1 · No reply 2");
  });
  it("flags far away and not checked in", () => {
    const t = tallyRollCall(rows, null, NOW);
    expect(t.farAway.map((r) => r.studentId)).toEqual(["a"]);
    expect(t.notCheckedIn.map((r) => r.studentId)).toEqual(["c"]);
  });
  it("warns when the latest head count (last 5 min) is below the IN_BUS answers", () => {
    const recent = new Date(NOW - 2 * 60_000).toISOString();
    expect(tallyRollCall(rows, { people: 2, createdAt: recent }, NOW).headcountWarning).toEqual({ people: 2, inBus: 3, countedAt: recent });
    expect(tallyRollCall(rows, { people: 3, createdAt: recent }, NOW).headcountWarning).toBeNull();
    expect(headcountWarning(3, { people: 1, createdAt: new Date(NOW - 6 * 60_000).toISOString() }, NOW)).toBeNull();
    expect(headcountWarning(3, null, NOW)).toBeNull();
  });
});

import { describe, it, expect } from "vitest";
import { decideSingleCamera, stopAtPosition, DUPLICATE_WINDOW_S, type SingleCameraDecisionInput } from "@/lib/gate/decision";
import { evaluateCiboForStopAdvance, evaluateCiboForTripEnd, type CiboReservation } from "@/lib/gate/cibo";

const baseSingle: SingleCameraDecisionInput = {
  matchedStudentId: null,
  reservedOnThisBus: false,
  alreadyBoardedOnTrip: false,
  alreadyAlightedOnTrip: false,
  atStartStop: false,
  atTerminalStop: false,
  stopIdAtPosition: "stop-2",
  gpsKnown: true,
  motionHint: null,
  speedKmh: 0,
  matchingOpenIncidentId: null,
  secondsSinceLastCapture: null,
};

describe("Single-camera cabin gate decision rules", () => {
  it("first sighting of reserved rider at pickup stop → BOARDED", () => {
    const d = decideSingleCamera({ ...baseSingle, matchedStudentId: "s1", reservedOnThisBus: true, motionHint: "ENTERING" });
    expect(d.outcome).toBe("BOARDED");
    expect(d.attendance).toBe("BOARDED");
    expect(d.reservationStatus).toBe("BOARDED");
  });

  it("first sighting of unreserved student → WRONG_BUS alert", () => {
    const d = decideSingleCamera({ ...baseSingle, matchedStudentId: "s1", reservedOnThisBus: false });
    expect(d.outcome).toBe("WRONG_BUS");
    expect(d.attendance).toBe("WRONG_BUS_TAP");
    expect(d.notifyConductor).toBe(true);
  });

  it("unknown face entering → UNAUTHORIZED_INTRUDER incident storing face for exit matching", () => {
    const d = decideSingleCamera({ ...baseSingle, motionHint: "ENTERING" });
    expect(d.outcome).toBe("UNAUTHORIZED");
    expect(d.incidents[0]).toMatchObject({ type: "UNAUTHORIZED_INTRUDER", severity: "CRITICAL", storeFaceForExitMatching: true });
  });

  it("already BOARDED rider seen seated / moving → PRESENCE heartbeat (never double-boards or wrongly alights)", () => {
    const d = decideSingleCamera({
      ...baseSingle,
      matchedStudentId: "s1",
      reservedOnThisBus: true,
      alreadyBoardedOnTrip: true,
      motionHint: "PRESENCE",
      speedKmh: 35,
      secondsSinceLastCapture: DUPLICATE_WINDOW_S + 10,
    });
    expect(d.outcome).toBe("PRESENCE");
    expect(d.presenceHeartbeat).toBe(true);
    expect(d.attendance).toBeNull();
    expect(d.reservationStatus).toBeNull();
  });

  it("already BOARDED rider exiting while bus is moving is treated as PRESENCE (not alighted)", () => {
    const d = decideSingleCamera({
      ...baseSingle,
      matchedStudentId: "s1",
      reservedOnThisBus: true,
      alreadyBoardedOnTrip: true,
      motionHint: "EXITING",
      speedKmh: 40,
      secondsSinceLastCapture: DUPLICATE_WINDOW_S + 10,
    });
    expect(d.outcome).toBe("PRESENCE");
    expect(d.presenceHeartbeat).toBe(true);
  });

  it("already BOARDED rider exiting while stopped at start stop → ROAMING alert", () => {
    const d = decideSingleCamera({
      ...baseSingle,
      matchedStudentId: "s1",
      reservedOnThisBus: true,
      alreadyBoardedOnTrip: true,
      atStartStop: true,
      stopIdAtPosition: "stop-1",
      motionHint: "EXITING",
      speedKmh: 0,
      secondsSinceLastCapture: DUPLICATE_WINDOW_S + 10,
    });
    expect(d.outcome).toBe("ROAMING");
    expect(d.roaming).toBe(true);
    expect(d.notifyConductor).toBe(true);
  });

  it("already BOARDED rider exiting while stopped at downstream stop bypasses duplicate window → ALIGHTED", () => {
    const d = decideSingleCamera({
      ...baseSingle,
      matchedStudentId: "s1",
      reservedOnThisBus: true,
      alreadyBoardedOnTrip: true,
      stopIdAtPosition: "stop-4",
      motionHint: "EXITING",
      speedKmh: 2,
      secondsSinceLastCapture: 15,
    });
    expect(d.outcome).toBe("ALIGHTED");
    expect(d.reservationStatus).toBe("ALIGHTED");
    expect(d.alightingConfidence).toBe("CONFIRMED_EXIT");
    expect(d.incidents).toHaveLength(0);
  });

  it("already BOARDED rider exiting away from every stop → ALIGHTED + UNEXPECTED_EXIT", () => {
    const d = decideSingleCamera({
      ...baseSingle,
      matchedStudentId: "s1",
      reservedOnThisBus: true,
      alreadyBoardedOnTrip: true,
      stopIdAtPosition: null,
      motionHint: "EXITING",
      speedKmh: 0,
    });
    expect(d.outcome).toBe("ALIGHTED");
    expect(d.incidents.map((x) => x.type)).toEqual(["UNEXPECTED_EXIT"]);
    expect(d.notifyConductor).toBe(true);
  });

  it("unknown face exiting matching an open intruder → INTRUDER_LEFT resolves incident", () => {
    const d = decideSingleCamera({
      ...baseSingle,
      motionHint: "EXITING",
      matchingOpenIncidentId: "inc-42",
    });
    expect(d.outcome).toBe("INTRUDER_LEFT");
    expect(d.resolveIncidentId).toBe("inc-42");
  });
});

describe("CIBO reconciler (Phase 2)", () => {
  const orderedStopIds = ["campus", "stop-1", "stop-2", "stop-3"];
  const nowMs = Date.parse("2026-11-26T12:00:00Z");

  it("evening CAMPUS_TO_HOME: auto-alights riders whose last_seen was at or before their home stop", () => {
    const reservations: CiboReservation[] = [
      {
        id: "r1",
        studentId: "s1",
        status: "BOARDED",
        boardingStopId: "campus",
        homeStopId: "stop-1",
        lastSeenStopId: "stop-1",
        lastSeenAt: new Date(nowMs - 300_000).toISOString(),
      },
      {
        id: "r2",
        studentId: "s2",
        status: "BOARDED",
        boardingStopId: "campus",
        homeStopId: "stop-2",
        lastSeenStopId: "stop-2",
        lastSeenAt: new Date(nowMs - 30_000).toISOString(), // still seen at stop-2
      },
    ];

    const res = evaluateCiboForStopAdvance({
      direction: "CAMPUS_TO_HOME",
      currentStopIndex: 2, // now at stop-2 (1 stop past s1's stop-1)
      orderedStopIds,
      reservations,
      nowMs,
    });

    expect(res.toAutoAlight).toEqual([
      { reservationId: "r1", studentId: "s1", alightedStopId: "stop-1", confidence: "INFERRED_CIBO" },
    ]);
    expect(res.pastStopWarnings).toHaveLength(0);
  });

  it("evening CAMPUS_TO_HOME: raises past-stop warning if rider is still seen inside cabin past home stop", () => {
    const reservations: CiboReservation[] = [
      {
        id: "r1",
        studentId: "s1",
        status: "BOARDED",
        boardingStopId: "campus",
        homeStopId: "stop-1",
        lastSeenStopId: "stop-2", // seen inside bus AT stop-2!
        lastSeenAt: new Date(nowMs - 20_000).toISOString(),
      },
    ];

    const res = evaluateCiboForStopAdvance({
      direction: "CAMPUS_TO_HOME",
      currentStopIndex: 2, // stop-2
      orderedStopIds,
      reservations,
      nowMs,
    });

    expect(res.toAutoAlight).toHaveLength(0);
    expect(res.pastStopWarnings).toEqual([
      { studentId: "s1", expectedStopId: "stop-1", currentStopId: "stop-2" },
    ]);
  });

  it("morning HOME_TO_CAMPUS trip END: auto-alights all remaining BOARDED riders at Campus terminus", () => {
    const morningStops = ["stop-1", "stop-2", "campus"];
    const reservations: CiboReservation[] = [
      {
        id: "r1",
        studentId: "s1",
        status: "BOARDED",
        boardingStopId: "stop-1",
        homeStopId: "stop-1",
        lastSeenStopId: "stop-1",
        lastSeenAt: null,
      },
    ];

    const actions = evaluateCiboForTripEnd({
      direction: "HOME_TO_CAMPUS",
      orderedStopIds: morningStops,
      reservations,
    });

    expect(actions).toEqual([
      { reservationId: "r1", studentId: "s1", alightedStopId: "campus", confidence: "TRIP_END" },
    ]);
  });
});

describe("stopAtPosition geofence", () => {
  const stops = [
    { id: "a", latitude: 29.35, longitude: 79.55, geofence_radius: 100 },
    { id: "b", latitude: 29.36, longitude: 79.56, geofence_radius: null },
  ];
  it("inside the radius", () => expect(stopAtPosition(stops, 29.3502, 79.5501)).toBe("a"));
  it("outside every radius", () => expect(stopAtPosition(stops, 29.4, 79.6)).toBeNull());
  it("missing GPS counts as no stop", () => expect(stopAtPosition(stops, null, null)).toBeNull());
  it("default radius 120 m when unset", () => expect(stopAtPosition(stops, 29.3609, 79.56)).toBe("b"));
});


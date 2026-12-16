/**
 * Single-camera (student-facing cabin camera) decision rules. Pure function: no I/O, fully unit-tested.
 *
 * - First sighting (not yet BOARDED, before terminus) → BOARDED (or WRONG_BUS / UNAUTHORIZED)
 * - Repeat sightings while BOARDED & seated / moving  → PRESENCE heartbeat (updates last_seen)
 * - Stopped EXITING motion at start stop              → ROAMING (conductor alert)
 * - Stopped EXITING motion downstream                 → ALIGHTED (+ UNEXPECTED_EXIT if off-stop)
 * - Back-to-camera exits without EXITING motion       → CIBO reconciler (cibo.ts)
 */
export const DUPLICATE_WINDOW_S = 120;

export type Door = "IN" | "OUT" | "CABIN";
export type MotionHint = "ENTERING" | "EXITING" | "PRESENCE";
export type AlightingConfidence = "CONFIRMED_EXIT" | "INFERRED_CIBO" | "TRIP_END" | "MANUAL";

export type Outcome =
  | "BOARDED"
  | "PRESENCE"
  | "WRONG_BUS"
  | "UNAUTHORIZED"
  | "ROAMING"
  | "ALIGHTED"
  | "INTRUDER_LEFT"
  | "UNKNOWN_LEFT_AT_START"
  | "UNKNOWN_DEBOARDER"
  | "DUPLICATE";

export interface SingleCameraDecisionInput {
  matchedStudentId: string | null;
  reservedOnThisBus: boolean;
  alreadyBoardedOnTrip: boolean;
  alreadyAlightedOnTrip: boolean;
  atStartStop: boolean;
  /** True when the bus has departed and is inside the route's final/terminus stop geofence. */
  atTerminalStop: boolean;
  stopIdAtPosition: string | null;
  gpsKnown?: boolean;
  motionHint: MotionHint | null;
  speedKmh: number | null;
  matchingOpenIncidentId: string | null;
  secondsSinceLastCapture: number | null;
}

export interface IncidentAction {
  type: "UNAUTHORIZED_INTRUDER" | "WRONG_BUS_BOARDING" | "UNEXPECTED_EXIT" | "UNKNOWN_DEBOARDER";
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  withEvidence: boolean;
  storeFaceForExitMatching: boolean;
}

export interface Decision {
  outcome: Outcome;
  attendance: "BOARDED" | "WRONG_BUS_TAP" | null;
  reservationStatus: "BOARDED" | "ALIGHTED" | null;
  presenceHeartbeat: boolean;
  alightingConfidence: AlightingConfidence | null;
  roaming: boolean;
  notifyConductor: boolean;
  incidents: IncidentAction[];
  resolveIncidentId: string | null;
}

const base = (outcome: Outcome): Decision => ({
  outcome,
  attendance: null,
  reservationStatus: null,
  presenceHeartbeat: false,
  alightingConfidence: null,
  roaming: false,
  notifyConductor: false,
  incidents: [],
  resolveIncidentId: null,
});

export function decideSingleCamera(i: SingleCameraDecisionInput): Decision {
  const isStopped = i.speedKmh === null || i.speedKmh <= 5;
  const offStop = i.gpsKnown !== false && !i.atStartStop && i.stopIdAtPosition === null;
  const unexpectedExit: IncidentAction = {
    type: "UNEXPECTED_EXIT",
    severity: "HIGH",
    withEvidence: true,
    storeFaceForExitMatching: false,
  };

  // Explicit exit while stopped bypasses the presence debounce so an immediate deboard is captured.
  const isImmediateExit = i.alreadyBoardedOnTrip && i.motionHint === "EXITING" && isStopped && !i.atStartStop;
  if (
    !isImmediateExit &&
    i.matchedStudentId &&
    i.secondsSinceLastCapture !== null &&
    i.secondsSinceLastCapture >= 0 &&
    i.secondsSinceLastCapture < DUPLICATE_WINDOW_S
  ) {
    return base("DUPLICATE");
  }

  // 1. Unknown face
  if (!i.matchedStudentId) {
    if (i.motionHint === "EXITING") {
      if (i.matchingOpenIncidentId) {
        return {
          ...base("INTRUDER_LEFT"),
          resolveIncidentId: i.matchingOpenIncidentId,
          notifyConductor: offStop,
          incidents: offStop ? [unexpectedExit] : [],
        };
      }
      if (i.atStartStop) return base("UNKNOWN_LEFT_AT_START");
      return {
        ...base("UNKNOWN_DEBOARDER"),
        notifyConductor: true,
        incidents: [
          { type: "UNKNOWN_DEBOARDER", severity: "MEDIUM", withEvidence: true, storeFaceForExitMatching: false },
          ...(offStop ? [unexpectedExit] : []),
        ],
      };
    }
    return {
      ...base("UNAUTHORIZED"),
      notifyConductor: true,
      incidents: [{ type: "UNAUTHORIZED_INTRUDER", severity: "CRITICAL", withEvidence: true, storeFaceForExitMatching: true }],
    };
  }

  // 2. Known student already BOARDED on this trip
  if (i.alreadyBoardedOnTrip) {
    if (i.motionHint === "EXITING" && isStopped) {
      if (i.atStartStop) {
        return { ...base("ROAMING"), roaming: true, notifyConductor: true };
      }
      return {
        ...base("ALIGHTED"),
        reservationStatus: i.reservedOnThisBus ? "ALIGHTED" : null,
        alightingConfidence: "CONFIRMED_EXIT",
        notifyConductor: offStop,
        incidents: offStop ? [unexpectedExit] : [],
      };
    }
    // Seated / moving / entering / static detection while onboard: record presence heartbeat only.
    return { ...base("PRESENCE"), presenceHeartbeat: true };
  }

  // 3. Known student already ALIGHTED earlier on this trip
  if (i.alreadyAlightedOnTrip) {
    if (i.motionHint === "EXITING" || i.atTerminalStop) {
      return base("DUPLICATE");
    }
    // Student re-entered the bus at a stop before terminus.
    if (!i.reservedOnThisBus) {
      return {
        ...base("WRONG_BUS"),
        attendance: "WRONG_BUS_TAP",
        notifyConductor: true,
        incidents: [{ type: "WRONG_BUS_BOARDING", severity: "MEDIUM", withEvidence: true, storeFaceForExitMatching: false }],
      };
    }
    return { ...base("BOARDED"), attendance: "BOARDED", reservationStatus: "BOARDED" };
  }

  // 4. First sighting of student on this trip (NOT_BOARDED → BOARDED or ALIGHTED at terminus)
  if (i.atTerminalStop && i.motionHint === "EXITING") {
    return {
      ...base("ALIGHTED"),
      reservationStatus: i.reservedOnThisBus ? "ALIGHTED" : null,
      alightingConfidence: "CONFIRMED_EXIT",
    };
  }

  if (!i.reservedOnThisBus) {
    return {
      ...base("WRONG_BUS"),
      attendance: "WRONG_BUS_TAP",
      notifyConductor: true,
      incidents: [{ type: "WRONG_BUS_BOARDING", severity: "MEDIUM", withEvidence: true, storeFaceForExitMatching: false }],
    };
  }
  return { ...base("BOARDED"), attendance: "BOARDED", reservationStatus: "BOARDED" };
}

/** Haversine distance in metres. */
export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export interface StopGeo {
  id: string;
  latitude: number;
  longitude: number;
  geofence_radius: number | null;
}

/** Stop whose geofence contains the point (closest wins). Default radius 120 m; GPS accuracy widens it up to +50 m. */
export function stopAtPosition(stops: StopGeo[], lat: number | null, lon: number | null, accuracyM = 0): string | null {
  if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  let best: { id: string; d: number } | null = null;
  for (const s of stops) {
    if (!Number.isFinite(s.latitude) || !Number.isFinite(s.longitude)) continue;
    // Stops are areas of at least 100 m (src/lib/fleet/areas.ts MIN_RADIUS_M.STOP); 120 m when not set.
    const radius = (s.geofence_radius && s.geofence_radius > 0 ? Math.max(100, s.geofence_radius) : 120) + Math.min(50, Math.max(0, accuracyM));
    const d = distanceMeters(lat, lon, s.latitude, s.longitude);
    if (d <= radius && (!best || d < best.d)) best = { id: s.id, d };
  }
  return best?.id ?? null;
}

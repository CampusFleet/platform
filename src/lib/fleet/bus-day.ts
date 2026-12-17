/**
 * A day for each bus (Task 4 of the fleet plan): which runs it drives, with the empty drives between places and
 * the waits in the campus parking area. Pure (tested in src/test/fleet-bus-day.test.ts); used by the daily
 * rollover instead of "first free bus on the route".
 *
 * Places: `depot:<rest zone id>` (far end of a route, where buses sleep) and `campus:<campus id>` (gate + parking).
 * An incoming run (HOME_TO_CAMPUS) starts at its route's depot and ends at campus; an outgoing run
 * (CAMPUS_TO_HOME) starts at campus and ends at the route's depot. Between shifts a bus waits at campus.
 *
 * Choosing a bus for a run (runs in start-time order):
 * 1. the route's own buses first, then other buses of the same campus (shared);
 * 2. a bus must be free (previous run end + turnaround) and able to reach the start (empty drive) in time;
 * 3. least empty driving wins, then the route's own bus, then the lowest bus id (stable plans).
 * A run with no bus that can make it gets busId null ("needs a bus"), as before.
 */
export const TURNAROUND_MIN = 20;
/** Empty-drive minutes when campus ↔ depot has not been worked out yet (Routes → Campus locations). */
export const UNKNOWN_DRIVE_MIN = 60;

export type Place = string; // "depot:<id>" | "campus:<id>"

export interface DayRun {
  routeId: string;
  shiftId: string;
  direction: "HOME_TO_CAMPUS" | "CAMPUS_TO_HOME" | "CAMPUS_TO_CAMPUS" | string;
  start: number; // minutes after midnight
  end: number;
  campusId: string | null;
  destinationCampusId?: string | null;
  depotId: string | null;
  /** Already in the database with this bus (a forced re-run keeps it). */
  fixedBusId?: number | null;
  /** Existing trip id (set for pre-scheduled ad-hoc inter-campus runs). */
  tripId?: string | null;
}

export interface DayBus {
  id: number;
  routeId: string | null;
  campusId: string | null;
  homeDepotId: string | null;
}

export interface DayStep {
  kind: "EMPTY" | "RUN" | "PARK";
  from: Place;
  to: Place;
  start: number;
  end: number;
  routeId?: string;
  shiftId?: string;
  tripId?: string | null;
}

export interface DayPlan {
  assignments: { routeId: string; shiftId: string; busId: number | null }[];
  days: Map<number, DayStep[]>;
  /** Empty-drive minutes over all buses (what sharing and positioning cost). */
  emptyMinutes: number;
}

export const campusPlace = (id: string | null) => (id ? `campus:${id}` : "campus:?");
export const depotPlace = (id: string | null) => (id ? `depot:${id}` : null);

function runPlaces(r: DayRun): { from: Place; to: Place } {
  const campus = campusPlace(r.campusId);
  if (r.direction === "CAMPUS_TO_CAMPUS") {
    return { from: campus, to: campusPlace(r.destinationCampusId || r.campusId) };
  }
  const depot = depotPlace(r.depotId) || campus; // a route without a depot starts and ends at campus
  return r.direction === "CAMPUS_TO_HOME" ? { from: campus, to: depot } : r.direction === "HOME_TO_CAMPUS" ? { from: depot, to: campus } : { from: campus, to: campus };
}

/** Empty-drive minutes between two places; driveMin(campusId, depotId) gives campus ↔ depot. */
export function emptyDriveMinutes(a: Place, b: Place, driveMin: (campusId: string, depotId: string) => number | undefined): number {
  if (a === b) return 0;
  const [ka, ia] = a.split(":");
  const [kb, ib] = b.split(":");
  if (ka === "campus" && kb === "depot") return driveMin(ia, ib) ?? UNKNOWN_DRIVE_MIN;
  if (ka === "depot" && kb === "campus") return driveMin(ib, ia) ?? UNKNOWN_DRIVE_MIN;
  if (ka === "depot" && kb === "depot") {
    // Depot to depot through no known road: via campus is the safe upper bound.
    return UNKNOWN_DRIVE_MIN * 2;
  }
  return UNKNOWN_DRIVE_MIN; // two campuses
}

export function planBusDays(input: {
  runs: DayRun[];
  buses: DayBus[];
  driveMin: (campusId: string, depotId: string) => number | undefined;
  /** Route → campus, for "same campus" sharing. */
  routeCampus: (routeId: string) => string | null;
  turnaround?: number;
}): DayPlan {
  const turn = input.turnaround ?? TURNAROUND_MIN;
  const state = new Map<number, { at: Place; freeAt: number; steps: DayStep[] }>();
  for (const b of input.buses) {
    const start = depotPlace(b.homeDepotId) || campusPlace(b.campusId || (b.routeId ? input.routeCampus(b.routeId) : null));
    state.set(b.id, { at: start, freeAt: -Infinity, steps: [] });
  }
  const busCampus = (b: DayBus) => b.campusId || (b.routeId ? input.routeCampus(b.routeId) : null);
  const runs = input.runs.slice().sort((a, b) => a.start - b.start || a.routeId.localeCompare(b.routeId));
  const assignments: DayPlan["assignments"] = [];
  let emptyMinutes = 0;

  const take = (bus: DayBus, r: DayRun) => {
    const s = state.get(bus.id)!;
    const { from, to } = runPlaces(r);
    const drive = emptyDriveMinutes(s.at, from, input.driveMin);
    if (drive > 0) {
      const leave = r.start - drive;
      if (s.at.startsWith("campus:") && Number.isFinite(s.freeAt) && leave > s.freeAt) s.steps.push({ kind: "PARK", from: s.at, to: s.at, start: s.freeAt, end: leave });
      s.steps.push({ kind: "EMPTY", from: s.at, to: from, start: leave, end: r.start });
      emptyMinutes += drive;
    } else if (s.at.startsWith("campus:") && Number.isFinite(s.freeAt) && r.start > s.freeAt) {
      s.steps.push({ kind: "PARK", from: s.at, to: s.at, start: s.freeAt, end: r.start });
    }
    s.steps.push({ kind: "RUN", from, to, start: r.start, end: r.end, routeId: r.routeId, shiftId: r.shiftId, tripId: r.tripId ?? null });
    s.at = to;
    s.freeAt = r.end + turn;
  };

  // Pre-reserved bus windows (e.g. Super Admin inter-campus trips already allocated for this date).
  const fixedWindowsByBus = new Map<number, DayRun[]>();
  for (const r of runs) {
    if (r.fixedBusId != null) {
      fixedWindowsByBus.set(r.fixedBusId, [...(fixedWindowsByBus.get(r.fixedBusId) || []), r]);
    }
  }

  for (const r of runs) {
    const { from, to } = runPlaces(r);
    if (r.fixedBusId != null) {
      const fixed = input.buses.find((b) => b.id === r.fixedBusId);
      if (fixed) take(fixed, r);
      assignments.push({ routeId: r.routeId, shiftId: r.shiftId, busId: r.fixedBusId });
      continue;
    }
    const campus = r.campusId || input.routeCampus(r.routeId);
    let best: { bus: DayBus; drive: number; own: boolean } | null = null;
    for (const b of input.buses) {
      const own = b.routeId === r.routeId;
      if (!own && (!campus || busCampus(b) !== campus)) continue;
      const s = state.get(b.id)!;
      const drive = emptyDriveMinutes(s.at, from, input.driveMin);
      if (s.freeAt + drive > r.start) continue;
      // Do not steal a bus already reserved for an overlapping pre-scheduled run later in the day.
      const fixedRuns = fixedWindowsByBus.get(b.id);
      if (
        fixedRuns?.some((fr) => {
          const frFrom = runPlaces(fr).from;
          const reposition = emptyDriveMinutes(to, frFrom, input.driveMin);
          return r.start < fr.end + turn && fr.start - reposition < r.end + turn;
        })
      ) {
        continue;
      }
      if (
        !best ||
        drive < best.drive ||
        (drive === best.drive && own && !best.own) ||
        (drive === best.drive && own === best.own && b.id < best.bus.id)
      ) {
        best = { bus: b, drive, own };
      }
    }
    if (best) take(best.bus, r);
    assignments.push({ routeId: r.routeId, shiftId: r.shiftId, busId: best ? best.bus.id : null });
  }

  // Night: back to the home depot when the day ended elsewhere (tomorrow starts there).
  const days = new Map<number, DayStep[]>();
  for (const b of input.buses) {
    const s = state.get(b.id)!;
    const home = depotPlace(b.homeDepotId);
    if (s.steps.length && home && s.at !== home) {
      const drive = emptyDriveMinutes(s.at, home, input.driveMin);
      const leave = Math.max(s.freeAt, 0);
      s.steps.push({ kind: "EMPTY", from: s.at, to: home, start: leave, end: leave + drive });
      emptyMinutes += drive;
    }
    if (s.steps.length) days.set(b.id, s.steps);
  }
  return { assignments, days, emptyMinutes };
}

/** Where a bus is at `minute` from its day plan; "road" while it is driving. */
export function placeAt(steps: DayStep[], minute: number, startPlace: Place): Place | "road" {
  let at: Place | "road" = startPlace;
  for (const s of steps) {
    if (s.start > minute) break;
    at = s.end <= minute || s.kind === "PARK" ? s.to : "road";
  }
  return at;
}

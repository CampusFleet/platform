import { emptyDriveMinutes, type DayStep, type Place } from "./bus-day";
/**
 * Places filling up and shift readiness (Task 5 of the fleet plan), from the day plans. Pure (tested in
 * src/test/fleet-capacity.test.ts).
 *
 * - Night load: buses that end the day at each depot, against rest_zones.fleet_capacity.
 * - Campus parking load: the most buses waiting (PARK) at a campus at the same time, against parking_bays.
 * - Over capacity → a suggested fix per extra bus (a depot: sleep at another depot of the campus with room,
 *   least extra empty driving), or only a warning when nothing fits (platform policy: warn, never block).
 */
export interface PlaceInfo {
  place: Place;
  name: string;
  capacity: number | null;
  campusId: string | null;
}

export interface Overflow {
  place: Place;
  name: string;
  campusId: string | null;
  load: number;
  capacity: number;
  overBy: number;
  /** One per extra bus; toPlace null = no depot has room (warning only). */
  fixes: { busId: number; toPlace: Place | null; toName: string | null; extraEmptyMin: number | null }[];
}

export function nightPlace(steps: DayStep[]): Place | null {
  return steps.length ? steps[steps.length - 1].to : null;
}

/** Most PARK steps at one place overlapping in time. */
export function peakParked(days: Map<number, DayStep[]>, place: Place): number {
  const edges: [number, number][] = [];
  for (const steps of Array.from(days.values())) for (const s of steps) if (s.kind === "PARK" && s.to === place && s.end > s.start) edges.push([s.start, 1], [s.end, -1]);
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, peak = 0;
  for (const [, d] of edges) peak = Math.max(peak, (cur += d));
  return peak;
}

export function findOverflows(input: {
  days: Map<number, DayStep[]>;
  places: PlaceInfo[];
  driveMin: (campusId: string, depotId: string) => number | undefined;
}): Overflow[] {
  const out: Overflow[] = [];
  const byPlace = new Map(input.places.map((p) => [p.place, p]));
  // Nights at depots.
  const night = new Map<Place, number[]>();
  for (const [busId, steps] of Array.from(input.days.entries())) {
    const p = nightPlace(steps);
    if (p && p.startsWith("depot:")) night.set(p, [...(night.get(p) || []), busId]);
  }
  const load = new Map<Place, number>(Array.from(night.entries()).map(([p, b]) => [p, b.length]));
  for (const [place, buses] of Array.from(night.entries())) {
    const info = byPlace.get(place);
    if (!info || info.capacity == null || buses.length <= info.capacity) continue;
    const overBy = buses.length - info.capacity;
    const fixes: Overflow["fixes"] = [];
    // The extra buses: highest ids move (stable), each to the depot with room and least extra driving.
    for (const busId of buses.slice().sort((a, b) => b - a).slice(0, overBy)) {
      const from = byPlace.get(place)!;
      let best: { p: PlaceInfo; extra: number } | null = null;
      for (const alt of input.places) {
        if (!alt.place.startsWith("depot:") || alt.place === place || alt.campusId !== from.campusId || alt.capacity == null) continue;
        if ((load.get(alt.place) || 0) >= alt.capacity) continue;
        const campus = `campus:${from.campusId}`;
        const extra = Math.max(0, emptyDriveMinutes(campus, alt.place, input.driveMin) - emptyDriveMinutes(campus, place, input.driveMin));
        if (!best || extra < best.extra) best = { p: alt, extra };
      }
      if (best) load.set(best.p.place, (load.get(best.p.place) || 0) + 1);
      fixes.push({ busId, toPlace: best?.p.place ?? null, toName: best?.p.name ?? null, extraEmptyMin: best ? best.extra : null });
    }
    out.push({ place, name: info.name, campusId: info.campusId, load: buses.length, capacity: info.capacity, overBy, fixes });
  }
  // Campus parking between shifts (warning only: buses must be at campus for the evening).
  for (const info of input.places) {
    if (!info.place.startsWith("campus:") || info.capacity == null) continue;
    const peak = peakParked(input.days, info.place);
    if (peak > info.capacity) out.push({ place: info.place, name: info.name, campusId: info.campusId, load: peak, capacity: info.capacity, overBy: peak - info.capacity, fixes: [] });
  }
  return out;
}

export interface ShiftReadiness {
  shiftId: string;
  runs: number;
  withBus: number;
  /** Runs per starting place that have no bus. */
  short: { place: Place; count: number }[];
}

/** Planned readiness: runs of each shift that have a bus, and where the missing ones start. */
export function shiftReadiness(assignments: { routeId: string; shiftId: string; busId: number | null; from: Place }[]): ShiftReadiness[] {
  const m = new Map<string, ShiftReadiness>();
  for (const a of assignments) {
    const r = m.get(a.shiftId) || { shiftId: a.shiftId, runs: 0, withBus: 0, short: [] };
    r.runs++;
    if (a.busId != null) r.withBus++;
    else {
      const s = r.short.find((x) => x.place === a.from);
      if (s) s.count++;
      else r.short.push({ place: a.from, count: 1 });
    }
    m.set(a.shiftId, r);
  }
  return Array.from(m.values());
}

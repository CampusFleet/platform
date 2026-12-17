/**
 * Outgoing combined runs (Task 10 of the fleet plan), the pure planner (tested in src/test/fleet-combine.test.ts).
 *
 * Outgoing runs of one shift and campus all start at campus once the boarding chart is final, so they can be
 * re-planned as a capacitated vehicle routing problem from one depot (campus) with Clarke–Wright style merging:
 * repeatedly join the two runs whose joining saves the most driving, while
 *  - the riders fit the smallest eligible bus in the group with SPARE_SEATS free (preferring runs with a driver
 *    assigned, then smallest capacity, then has conductor, then most riders already on board, then lowest busId;
 *    if no fitting bus has a driver, the smallest fitting bus is still picked and flagged `hasDriver: false` so
 *    the manager is notified to assign one before departure);
 *  - no rider is more than MAX_EXTRA (25%, owner decision) later at their stop than on their own route
 *    (never less than MIN_GRACE_MIN, so a 3-minute ride may become 5);
 *  - the joined run ends before the shift's end (when known).
 * Driving counted: campus → rider stops → the run's end depot, plus, for a bus taken off, the empty drive from
 * campus to its depot when tomorrow's morning runs there still need it (needTomorrow: buses needed per depot;
 * alreadyThere: buses sleeping there without an evening run). A bus not needed there stays in the campus parking.
 * Without needTomorrow every bus taken off drives home, so joining only pays when it really saves driving.
 * Only rider stops are visited; no stop changes.
 */
export const SPARE_SEATS = 2;
export const MAX_EXTRA = 0.25;
export const MIN_GRACE_MIN = 2;

export interface CombineRun {
  tripId: string;
  busId: number;
  capacity: number;
  /** Whether a driver is assigned to this trip (`undefined` treated as `true` for callers without crew data). */
  hasDriver?: boolean;
  /** Whether a conductor is assigned to this trip (soft tie-breaker). */
  hasConductor?: boolean;
  /** Rider stops in this run's own order with how many get off there. */
  stops: { stopId: string; riders: number }[];
  /** Where the run ends (its route's depot, or the last stop). */
  endPlace: string;
  /** Where the bus sleeps (for the empty drive when it is taken off). */
  homePlace: string;
}

export interface CombinedRun {
  /** The run that stays (its bus drives the joined run). */
  tripId: string;
  busId: number;
  /** False when no fitting bus in the group has a driver assigned (manager must assign one). */
  hasDriver: boolean;
  /** Runs taken off; their riders move to tripId. */
  absorbed: string[];
  stops: string[];
  endPlace: string;
  drivingMin: number;
}

export type TimeFn = (from: string, to: string) => number | undefined;

const CAMPUS = "campus";

/** Minutes along a path, or null when a leg is unknown. */
function pathTime(path: string[], t: TimeFn): number | null {
  let sum = 0;
  for (let i = 0; i < path.length - 1; i++) {
    if (path[i] === path[i + 1]) continue;
    const m = t(path[i], path[i + 1]);
    if (m == null) return null;
    sum += m;
  }
  return sum;
}

/** Arrival minute at each stop from campus. */
function arrivals(stops: string[], t: TimeFn): Map<string, number> | null {
  const out = new Map<string, number>();
  let at = 0;
  let prev = CAMPUS;
  for (const s of stops) {
    if (s !== prev) {
      const m = t(prev, s);
      if (m == null) return null;
      at += m;
    }
    if (!out.has(s)) out.set(s, at);
    prev = s;
  }
  return out;
}

interface Group {
  keep: CombineRun;
  members: CombineRun[];
  stops: string[];
  riders: number;
  endPlace: string;
  main: number;
}

export interface NightNeed {
  /** Buses needed at each depot tomorrow morning (missing place = unknown: buses always go back). */
  needTomorrow?: Map<string, number>;
  /** Buses already sleeping at each depot that have no evening run in this plan. */
  alreadyThere?: Map<string, number>;
}

const hasAssignedDriver = (r: CombineRun) => r.hasDriver !== false;
const runRiderCount = (r: CombineRun) => r.stops.reduce((sum, s) => sum + s.riders, 0);

/** Pick the minimum-capacity fitting bus: driver first, smallest capacity, conductor, most riders, lowest busId. */
function pickKeptBus(members: CombineRun[], riders: number): CombineRun | null {
  const fit = members.filter((m) => m.capacity > 0 && riders <= m.capacity - SPARE_SEATS);
  if (!fit.length) return null;
  const crewed = fit.filter(hasAssignedDriver);
  const pool = crewed.length ? crewed : fit;
  return pool
    .slice()
    .sort(
      (x, y) =>
        x.capacity - y.capacity ||
        Number(Boolean(y.hasConductor)) - Number(Boolean(x.hasConductor)) ||
        runRiderCount(y) - runRiderCount(x) ||
        x.busId - y.busId
    )[0];
}

/** Empty driving of the buses taken off, and where each sleeps. */
function nightDrives(groups: Group[], t: TimeFn, night: NightNeed): { minutes: number; sleep: Map<string, string> } | null {
  const ending = new Map<string, number>();
  for (const g of groups) ending.set(g.endPlace, (ending.get(g.endPlace) || 0) + 1);
  const removed = groups.flatMap((g) => g.members.filter((m) => m.tripId !== g.keep.tripId)).sort((x, y) => x.busId - y.busId);
  const byHome = new Map<string, CombineRun[]>();
  for (const m of removed) byHome.set(m.homePlace, [...(byHome.get(m.homePlace) || []), m]);
  let minutes = 0;
  const sleep = new Map<string, string>();
  for (const [home, buses] of Array.from(byHome.entries())) {
    const need = night.needTomorrow?.get(home);
    const have = (night.alreadyThere?.get(home) || 0) + (ending.get(home) || 0);
    const deficit = need == null ? buses.length : Math.max(0, need - have);
    buses.forEach((m, i) => {
      if (i < deficit && home !== CAMPUS) {
        const e = t(CAMPUS, home);
        if (e == null) minutes = NaN;
        else minutes += e;
        sleep.set(m.tripId, home);
      } else sleep.set(m.tripId, CAMPUS);
    });
  }
  return Number.isFinite(minutes) ? { minutes, sleep } : null;
}

function totalCost(groups: Group[], t: TimeFn, night: NightNeed): number | null {
  const n = nightDrives(groups, t, night);
  return n ? groups.reduce((a, g) => a + g.main, 0) + n.minutes : null;
}

export function combineRuns(input: { runs: CombineRun[]; time: TimeFn; shiftMinutes?: number | null } & NightNeed): { plan: CombinedRun[]; savedMin: number; sleep: Map<string, string> } {
  const night: NightNeed = { needTomorrow: input.needTomorrow, alreadyThere: input.alreadyThere };
  const t = input.time;
  // Each rider's own-route arrival (the yardstick for the 25% rule).
  const own = new Map<string, number>(); // `${tripId}|${stopId}` → minutes
  const groups: Group[] = [];
  for (const r of input.runs) {
    const order = r.stops.filter((s) => s.riders > 0).map((s) => s.stopId);
    const arr = arrivals(order, t);
    if (!arr) continue; // unknown road times: this run is left as it is
    for (const [s, m] of Array.from(arr.entries())) own.set(`${r.tripId}|${s}`, m);
    const main = pathTime([CAMPUS, ...order, r.endPlace], t);
    if (main == null) continue;
    groups.push({ keep: r, members: [r], stops: order, riders: runRiderCount(r), endPlace: r.endPlace, main });
  }
  const startCost = totalCost(groups, t, night) ?? 0;
  let current = startCost;

  const ok = (members: CombineRun[], stops: string[], endPlace: string): boolean => {
    const arr = arrivals(stops, t);
    if (!arr) return false;
    for (const m of members) {
      for (const s of m.stops) {
        if (s.riders <= 0) continue;
        const base = own.get(`${m.tripId}|${s.stopId}`);
        const now = arr.get(s.stopId);
        if (base == null || now == null) return false;
        if (now > Math.max(base * (1 + MAX_EXTRA), base + MIN_GRACE_MIN)) return false;
      }
    }
    if (input.shiftMinutes != null) {
      const total = pathTime([CAMPUS, ...stops, endPlace], t);
      if (total == null || total > input.shiftMinutes) return false;
    }
    return true;
  };

  for (;;) {
    let best: { i: number; j: number; g: Group; saving: number } | null = null;
    for (let i = 0; i < groups.length; i++) {
      for (let j = 0; j < groups.length; j++) {
        if (i === j) continue;
        const a = groups[i];
        const b = groups[j];
        const members = [...a.members, ...b.members];
        const riders = a.riders + b.riders;
        const keep = pickKeptBus(members, riders);
        if (!keep) continue;
        const stops = [...a.stops, ...b.stops.filter((s) => !a.stops.includes(s))];
        const endPlace = b.endPlace;
        if (!ok(members, stops, endPlace)) continue;
        const main = pathTime([CAMPUS, ...stops, endPlace], t);
        if (main == null) continue;
        const g: Group = { keep, members, stops, riders, endPlace, main };
        const trial = groups.filter((_, k) => k !== i && k !== j).concat(g);
        const cost = totalCost(trial, t, night);
        if (cost == null) continue;
        const saving = current - cost;
        if (saving > 0.5 && (!best || saving > best.saving)) best = { i, j, g, saving };
      }
    }
    if (!best) break;
    const { i, j, g } = best;
    groups.splice(Math.max(i, j), 1);
    groups.splice(Math.min(i, j), 1);
    groups.push(g);
    current -= best.saving;
  }

  const plan = groups
    .filter((g) => g.members.length > 1)
    .map((g) => ({
      tripId: g.keep.tripId,
      busId: g.keep.busId,
      hasDriver: hasAssignedDriver(g.keep),
      absorbed: g.members.filter((m) => m.tripId !== g.keep.tripId).map((m) => m.tripId),
      stops: g.stops,
      endPlace: g.endPlace,
      drivingMin: Math.round(pathTime([CAMPUS, ...g.stops, g.endPlace], t) || 0),
    }));
  return { plan, savedMin: Math.max(0, Math.round(startCost - current)), sleep: nightDrives(groups, t, night)?.sleep || new Map() };
}

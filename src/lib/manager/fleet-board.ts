/**
 * Bus → route board (client-safe, no I/O; tests in src/test/fleet-board.test.ts).
 *
 * The manager moves buses on a draft (drag and drop or tap to pick, then tap a slot) and publishes all
 * moves at once. A draft is a map busId → routeId (null = not on a route). Publishing sends only the
 * buses whose route changed. It is permanent and starts with the next run: a bus that takes another bus's
 * place (`replacementsOf`) also takes that bus's runs that have not started. Riders booked on those runs
 * are told about their run; the other riders of every changed route are told once about the route.
 */
export type Assignments = Record<number, string | null>;

export interface BoardBus {
  id: number;
  routeId: string | null;
  capacity: number | null;
  status: string | null;
}

export interface BusChange {
  busId: number;
  from: string | null;
  to: string | null;
}

/** Peak buffer used for "buses needed" (same 10% as the Passenger demand page). */
export const PEAK_BUFFER = 1.1;

export const isInService = (b: Pick<BoardBus, "status">) => b.status !== "MAINTENANCE" && b.status !== "INACTIVE";

export function assignmentsOf(buses: BoardBus[]): Assignments {
  const out: Assignments = {};
  for (const b of buses) out[b.id] = b.routeId ?? null;
  return out;
}

/** Average seats of the buses in service, or null when no in-service bus has a capacity set. */
export function averageCapacity(buses: BoardBus[]): number | null {
  const caps = buses.filter(isInService).map((b) => Number(b.capacity)).filter((c) => Number.isFinite(c) && c > 0);
  if (caps.length === 0) return null;
  return Math.round(caps.reduce((a, c) => a + c, 0) / caps.length);
}

/** Buses a route needs for its riders with the peak buffer. 0 riders → 0. Unknown capacity → null. */
export function busesNeeded(riders: number, avgCapacity: number | null): number | null {
  if (riders <= 0) return 0;
  if (!avgCapacity || avgCapacity <= 0) return null;
  return Math.ceil(Math.ceil(riders * PEAK_BUFFER) / avgCapacity);
}

/**
 * Moves `busId` to `to` (a route or null for the pool). When `swapWith` is a bus on `to`, that bus
 * takes the moved bus's old place (its old route, or the pool). Returns a new draft.
 */
export function moveBus(draft: Assignments, busId: number, to: string | null, swapWith?: number | null): Assignments {
  if (!(busId in draft)) return draft;
  const from = draft[busId] ?? null;
  const next: Assignments = { ...draft, [busId]: to };
  if (swapWith != null && swapWith !== busId && swapWith in draft && (draft[swapWith] ?? null) === to) {
    next[swapWith] = from;
  }
  return next;
}

/** Buses whose route differs between the saved plan and the draft, in bus id order. */
export function diffAssignments(saved: Assignments, draft: Assignments): BusChange[] {
  return Object.keys(draft)
    .map(Number)
    .sort((a, b) => a - b)
    .filter((id) => (saved[id] ?? null) !== (draft[id] ?? null))
    .map((busId) => ({ busId, from: saved[busId] ?? null, to: draft[busId] ?? null }));
}

/** Routes whose set of buses changes (old and new route of every moved bus). */
export function affectedRoutes(changes: BusChange[]): string[] {
  const s = new Set<string>();
  for (const c of changes) {
    if (c.from) s.add(c.from);
    if (c.to) s.add(c.to);
  }
  return Array.from(s).sort();
}

/** Rider message for one route after a change. Bus numbers only (never trip ids or codes). */
export function riderMessage(routeName: string, busNumbers: number[], fromNextRun = false): { title: string; message: string } {
  const start = fromNextRun ? "From the next run" : "From tomorrow";
  const sorted = Array.from(new Set(busNumbers)).sort((a, b) => a - b);
  const list = sorted.map((n) => `Bus ${n}`);
  const buses = list.length <= 1 ? list[0] : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
  return sorted.length
    ? { title: `Bus change on ${routeName}`, message: `${start}, ${routeName} runs on ${buses}. Check your bus number before boarding.` }
    : { title: `Bus change on ${routeName}`, message: `${start}, no bus is assigned to ${routeName} yet. The transport office will tell you when one is.` };
}

export interface Replacement {
  /** Bus leaving the route. */
  out: number;
  /** Bus taking its place (from the next run on, and in the standing plan). */
  in: number;
  route: string;
}

/**
 * Which bus takes which bus's place, per route: buses that left a route are paired, in bus id order,
 * with buses that joined it. A drop onto a bus (one out, one in) is the common case; a two-way swap
 * gives one pair on each route. Extra joiners are additions and extra leavers are removals (no pair).
 */
export function replacementsOf(changes: BusChange[]): Replacement[] {
  const out: Replacement[] = [];
  for (const route of affectedRoutes(changes)) {
    const left = changes.filter((c) => c.from === route).map((c) => c.busId).sort((a, b) => a - b);
    const joined = changes.filter((c) => c.to === route).map((c) => c.busId).sort((a, b) => a - b);
    for (let i = 0; i < Math.min(left.length, joined.length); i++) out.push({ out: left[i], in: joined[i], route });
  }
  return out;
}

/** Rider / crew message for one run that moved to another bus. Shift and route names, bus numbers only. */
export function runBusChangeMessage(p: { routeName: string; shiftName: string; when: string; from: number | null; to: number }): { title: string; message: string } {
  const was = p.from != null ? ` (was Bus ${p.from})` : "";
  return {
    title: `Bus changed: ${p.shiftName}`,
    message: `${p.routeName}, ${p.shiftName} ${p.when} now runs on Bus ${p.to}${was}. Your stop and time stay the same.`,
  };
}

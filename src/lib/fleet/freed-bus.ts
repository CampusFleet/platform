import { SPARE_SEATS } from "./combine";
import type { DayStep, Place } from "./bus-day";
/**
 * The bus taken off by an incoming live merge (fleet plan §16b, "freed bus"). Pure; tested in
 * src/test/fleet-standby.test.ts. Server side: src/lib/fleet/standby-server.ts, table fleet_standby
 * (migration 20270202).
 *
 * At merge execution (freed bus B at the merge stop):
 * - HOME: B has no later run today → empty drive to its home depot (buses.home_rest_zone_id); later PARK steps
 *   and the night drive are dropped.
 * - STANDBY: B has a later run from campus → empty drive to the home depot, PARK there until that run's chart
 *   lock, then EMPTY depot → campus, then the run. Decided again at the chart lock (decideAtChartLock).
 * - CAMPUS (today's behaviour: the run step becomes an empty drive to campus, the bus parks there) when there is
 *   no time to go back and come again: chartLock − now < drive(stop → depot) + drive(depot → campus), or when
 *   the home depot, the chart lock or the later run's start at campus is unknown.
 *
 * At the chart lock of B's later run:
 * - riders = every non-cancelled seat on that run (chart seats, needs_confirmation still pending or confirmed,
 *   leave-early bookings, teachers' reservations);
 * - capacity without B = other buses of that shift on the same route + idle buses at campus, each
 *   capacity − already booked − 2 spare seats;
 * - fits and one bus can take the whole run → RELEASED (that bus takes it); otherwise or with missing data → CALLED.
 */
export type FreedDecision = "HOME" | "STANDBY" | "CAMPUS";
export interface PlanStep extends DayStep {
  seq: number;
}
export interface FreedBusInput {
  /** B's saved day plan for today, in seq order. */
  steps: PlanStep[];
  /** The run B was taken off. */
  mergedTripId: string;
  /** IST minutes after midnight. */
  now: number;
  /** Where B is now (the merge stop: `stop:<id>`). */
  at: string;
  /** `depot:<buses.home_rest_zone_id>`, null when not set. */
  homeDepot: Place | null;
  /** Empty-drive minutes between two places (unknown already resolved by the caller, e.g. 60). */
  drive: (from: string, to: string) => number;
  /** Chart lock (IST minutes) of a later run, null when unknown. */
  chartLock: (tripId: string) => number | null;
}
export interface FreedBusPlan {
  decision: FreedDecision;
  /** First seq replaced by `steps`. */
  fromSeq: number;
  /** New tail of the day plan (seq from fromSeq). */
  steps: DayStep[];
  reason: string;
  standby?: { tripId: string; decideAt: number; depot: Place; runStart: number; shiftId: string | null };
}
const asEmpty = (s: DayStep): DayStep => ({ kind: "EMPTY", from: s.from, to: s.to, start: s.start, end: s.end });
const strip = ({ seq: _s, ...s }: PlanStep): DayStep => s;
/** What B does after the merge; null when B has no saved plan for that run (the caller keeps today's behaviour). */
export function planFreedBus(input: FreedBusInput): FreedBusPlan | null {
  const i = input.steps.findIndex((s) => s.kind === "RUN" && s.tripId === input.mergedTripId);
  if (i < 0) return null;
  const merged = input.steps[i];
  const rest = input.steps.slice(i + 1);
  const laterAt = rest.findIndex((s) => s.kind === "RUN");
  const campus: FreedBusPlan = { decision: "CAMPUS", fromSeq: merged.seq, steps: [asEmpty(merged), ...rest.map(strip)], reason: "" };
  const now = Math.max(input.now, merged.start);
  if (laterAt < 0) {
    if (!input.homeDepot) return { ...campus, reason: "no home depot set" };
    const d = input.drive(input.at, input.homeDepot);
    return {
      decision: "HOME",
      fromSeq: merged.seq,
      steps: [{ kind: "EMPTY", from: merged.from, to: input.homeDepot, start: merged.start, end: now + d }],
      reason: "no later run today",
    };
  }
  const later = rest[laterAt];
  if (!later.from.startsWith("campus:")) return { ...campus, reason: "later run does not start at campus" };
  if (!input.homeDepot) return { ...campus, reason: "no home depot set" };
  const lock = later.tripId ? input.chartLock(later.tripId) : null;
  if (lock == null) return { ...campus, reason: "chart lock time unknown" };
  const toDepot = input.drive(input.at, input.homeDepot);
  const toCampus = input.drive(input.homeDepot, later.from);
  if (lock - now < toDepot + toCampus) return { ...campus, reason: `no time: ${lock - now} min to the chart lock, ${toDepot + toCampus} min there and back` };
  const arrive = now + toDepot;
  return {
    decision: "STANDBY",
    fromSeq: merged.seq,
    steps: [
      { kind: "EMPTY", from: merged.from, to: input.homeDepot, start: merged.start, end: arrive },
      { kind: "PARK", from: input.homeDepot, to: input.homeDepot, start: arrive, end: lock },
      { kind: "EMPTY", from: input.homeDepot, to: later.from, start: lock, end: lock + toCampus },
      ...rest.slice(laterAt).map(strip),
    ],
    reason: `standby until the chart lock`,
    standby: { tripId: later.tripId!, decideAt: lock, depot: input.homeDepot, runStart: later.start, shiftId: later.shiftId ?? null },
  };
}
// ─── Chart lock decision ─────────────────────────────────────────────────────
export type Cover =
  | { kind: "SAME_ROUTE_RUN"; tripId: string; busId: number; busNumber: string; capacity: number | null; booked: number | null }
  | { kind: "IDLE"; busId: number; busNumber: string; capacity: number | null; hasDriver: boolean };
export type StandbyDecision =
  | { status: "RELEASED"; cover: Cover; riders: number; capacityWithoutB: number }
  | { status: "CALLED"; reason: "NO_DATA" | "SHORT" | "NO_SINGLE_BUS"; riders: number | null; capacityWithoutB: number };
/** Free seats a cover bus offers (capacity − booked − 2 spare); null when its data is missing or it has no driver. */
export function coverFree(c: Cover): number | null {
  if (c.capacity == null || !Number.isFinite(c.capacity) || c.capacity <= 0) return null;
  if (c.kind === "IDLE") return c.hasDriver ? Math.max(0, c.capacity - SPARE_SEATS) : null;
  if (c.booked == null) return null;
  return Math.max(0, c.capacity - c.booked - SPARE_SEATS);
}
/**
 * At the chart lock of the standby bus's run. Always CALLED when unsure. RELEASED needs one bus that takes the
 * whole run (riders cannot be split across buses in one step): an idle bus at campus first (smallest that fits;
 * it takes the run with manager_update_run), else another run of the shift on the same route (riders move with
 * move_riders_between_runs).
 */
export function decideAtChartLock(input: { riders: number | null; covers: Cover[] }): StandbyDecision {
  const usable = input.covers.map((c) => ({ c, free: coverFree(c) })).filter((x): x is { c: Cover; free: number } => x.free != null);
  const capacityWithoutB = usable.reduce((a, x) => a + x.free, 0);
  const riders = input.riders;
  if (riders == null || !Number.isFinite(riders) || riders < 0) return { status: "CALLED", reason: "NO_DATA", riders: null, capacityWithoutB };
  if (riders > capacityWithoutB || !usable.length) return { status: "CALLED", reason: "SHORT", riders, capacityWithoutB };
  const fits = usable.filter((x) => x.free >= riders);
  const pick =
    fits.filter((x) => x.c.kind === "IDLE").sort((a, b) => a.free - b.free || a.c.busId - b.c.busId)[0] ||
    fits.filter((x) => x.c.kind === "SAME_ROUTE_RUN").sort((a, b) => a.free - b.free || a.c.busId - b.c.busId)[0];
  if (!pick) return { status: "CALLED", reason: "NO_SINGLE_BUS", riders, capacityWithoutB };
  return { status: "RELEASED", cover: pick.c, riders, capacityWithoutB };
}
/** B's plan tail after CALLED: leave the depot now for campus (replaces the planned EMPTY from the chart lock). */
export function calledTail(steps: PlanStep[], tripId: string, now: number, drive: number): { fromSeq: number; steps: DayStep[] } | null {
  const r = steps.findIndex((s) => s.kind === "RUN" && s.tripId === tripId);
  if (r < 1 || steps[r - 1].kind !== "EMPTY") return null;
  const e = steps[r - 1];
  return { fromSeq: e.seq, steps: [{ ...strip(e), start: now, end: now + drive }, ...steps.slice(r).map(strip)] };
}
/**
 * B's plan tail after RELEASED: it stays at the depot. The EMPTY to campus and the run go; when a later run
 * remains, an empty drive to its start is put before it; otherwise the rest (night drive) is dropped.
 */
export function releasedTail(steps: PlanStep[], tripId: string, depot: Place, drive: (from: string, to: string) => number): { fromSeq: number; steps: DayStep[] } | null {
  const r = steps.findIndex((s) => s.kind === "RUN" && s.tripId === tripId);
  if (r < 0) return null;
  const fromSeq = r >= 1 && steps[r - 1].kind === "EMPTY" ? steps[r - 1].seq : steps[r].seq;
  const after = steps.slice(r + 1);
  const next = after.findIndex((s) => s.kind === "RUN");
  if (next < 0) return { fromSeq, steps: [] };
  const run = after[next];
  const d = drive(depot, run.from);
  const lead: DayStep[] = run.from === depot ? [] : [{ kind: "EMPTY", from: depot, to: run.from, start: run.start - d, end: run.start }];
  return { fromSeq, steps: [...lead, ...after.slice(next).map(strip)] };
}
// ─── Texts (bus numbers, place names, shift names and times only; never trip ids) ───
export const hhmm = (m: number) => `${String(Math.floor((((m % 1440) + 1440) % 1440) / 60)).padStart(2, "0")}:${String(((m % 60) + 60) % 60).padStart(2, "0")}`;
/** Manager line under the merge notice / Trips banner. */
export function freedBusNote(busNumber: string, decision: FreedDecision, depotName: string | null, decideAt: number | null): string {
  if (decision === "HOME") return `Bus ${busNumber} → home depot (not needed today)`;
  if (decision === "STANDBY") return `Bus ${busNumber} → ${depotName || "home"} depot (standby until the ${decideAt != null ? hhmm(decideAt) : "next"} chart lock)`;
  return `Bus ${busNumber} → campus`;
}
/** Message to the freed bus's crew when the merge is done. */
export function freedCrewMessage(busNumber: string, decision: FreedDecision, depotName: string | null, campusName: string, run: { name: string; start: number } | null, decideAt: number | null): string {
  if (decision === "HOME") return `Bus ${busNumber}: drive back to ${depotName || "your home"} depot. No more runs for this bus today.`;
  if (decision === "STANDBY")
    return `Bus ${busNumber}: drive to ${depotName || "your home"} depot and wait. At ${decideAt != null ? hhmm(decideAt) : "the chart lock"} you will be told if you are needed at ${campusName}${run ? ` for the ${hhmm(run.start)} ${run.name}` : ""}.`;
  return `Bus ${busNumber}: drive on empty to ${campusName} and park.`;
}
/** CALLED: to the standby bus's crew. */
export function calledCrewMessage(busNumber: string, campusName: string, run: { name: string; start: number }): string {
  return `Bus ${busNumber}: come to ${campusName} now for the ${hhmm(run.start)} ${run.name}`;
}
/** RELEASED: to the standby bus's crew. */
export function releasedCrewMessage(busNumber: string, depotName: string | null, run: { name: string; start: number }, coverBus: string): string {
  return `Bus ${busNumber}: not needed for the ${hhmm(run.start)} ${run.name}. Bus ${coverBus} takes it. Stay at ${depotName || "the"} depot.`;
}
/** FLEET_STANDBY message to the campus's managers. */
export function standbyManagerMessage(d: StandbyDecision, busNumber: string, depotName: string | null, campusName: string, run: { name: string; start: number }): string {
  const what = `the ${hhmm(run.start)} ${run.name}`;
  if (d.status === "RELEASED") return `Bus ${busNumber} stays at ${depotName || "its"} depot: Bus ${d.cover.busNumber} takes ${what} (${d.riders} riders, ${d.capacityWithoutB} seats free on other buses).`;
  const why =
    d.reason === "NO_DATA"
      ? "the rider count could not be read"
      : d.reason === "SHORT"
      ? `${d.riders} riders, only ${d.capacityWithoutB} seats free on other buses`
      : `${d.riders} riders do not fit on any one other bus`;
  return `Bus ${busNumber} called to ${campusName} for ${what} (${why}).`;
}

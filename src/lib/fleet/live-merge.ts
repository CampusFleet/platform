/**
 * Incoming merge at a merge stop (Task 9 of the fleet plan), the pure part (tested in src/test/fleet-live-merge.test.ts).
 *
 * Two running incoming buses at the same merge stop: one can be taken off when
 *  - every stop it still has after the merge stop is also ahead on the other bus (the rest of the route is shared), and
 *  - its riders (on board + still to pick up from the merge stop on) fit in the other bus's real free seats
 *    (capacity − on board − still to pick up there).
 * Riders marked missed at passed stops are not counted (they are ABSENT). The bus with fewer riders is the one
 * taken off; ties take off the higher bus number (stable).
 */
export interface LiveRun {
  tripId: string;
  busNumber: number;
  capacity: number;
  /** Riders on board now. */
  onboard: number;
  /** Riders still to pick up from the merge stop on, by stop. */
  pending: { stopId: string; count: number }[];
  /** Stops from the merge stop to the end, in order (merge stop included). */
  aheadStops: string[];
}

export interface MergeDecision {
  sourceTripId: string;
  targetTripId: string;
  moving: number;
  freeSeatsAfter: number;
}

const riders = (r: LiveRun) => r.onboard + r.pending.filter((p) => r.aheadStops.includes(p.stopId)).reduce((s, p) => s + p.count, 0);

export function decideMerge(a: LiveRun, b: LiveRun): MergeDecision | null {
  const order = riders(a) < riders(b) || (riders(a) === riders(b) && a.busNumber > b.busNumber) ? [[a, b], [b, a]] : [[b, a], [a, b]];
  for (const [src, tgt] of order) {
    if (!src.aheadStops.every((s) => tgt.aheadStops.includes(s))) continue;
    const moving = riders(src);
    const load = riders(tgt);
    if (tgt.capacity > 0 && load + moving <= tgt.capacity) {
      return { sourceTripId: src.tripId, targetTripId: tgt.tripId, moving, freeSeatsAfter: tgt.capacity - load - moving };
    }
  }
  return null;
}

/** The manager can undo for this long before riders are moved. */
export const UNDO_SECONDS = 120;

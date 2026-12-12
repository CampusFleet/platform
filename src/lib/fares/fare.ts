/**
 * Per-trip fare rules (pure; no database). The database applies the same formula in
 * fare_for() (migration 20261220_fares_wallet.sql); keep the two in step.
 *
 * fare = max(minimum, base + km × per-km rate, rounded up to the next round_to). Money is in paise.
 */

export interface FareRates {
  basePaise: number;
  perKmPaise: number;
  minPaise: number;
  roundToPaise: number;
}

/** Fare in paise for a ride of `meters` road distance, or null when the distance is not known. */
export function computeFare(meters: number | null | undefined, rates: FareRates): number | null {
  if (meters === null || meters === undefined || !Number.isFinite(meters) || meters < 0) return null;
  const round = Math.max(1, Math.round(rates.roundToPaise));
  const raw = rates.basePaise + (meters / 1000) * rates.perKmPaise;
  // Same as SQL ceil(raw / round) * round; the epsilon keeps 1000.0000001 from rounding up a step.
  const rounded = Math.ceil(raw / round - 1e-9) * round;
  return Math.max(Math.round(rates.minPaise), rounded);
}

/** "₹45" or "₹45.50". */
export function formatRupees(paise: number): string {
  const rupees = paise / 100;
  return `₹${Number.isInteger(rupees) ? rupees.toLocaleString("en-IN") : rupees.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Rupees typed by an admin ("12.5") → paise (1250). Null when it is not a valid amount. */
export function rupeesToPaise(value: number | string): number | null {
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

/**
 * Road distance from each stop to campus along the route.
 * `legsKm[i]` is the road distance between waypoint i and i + 1, where the waypoints are the stops in route
 * order with the campus added at the campus end. With the campus at the end (to campus), a stop's distance is
 * the sum of the legs after it; with the campus at the start (going home), the sum of the legs before it.
 * Returns metres per stop, in stop order.
 */
export function stopDistancesToCampus(legsKm: number[], stopCount: number, campusAtEnd: boolean): number[] {
  if (legsKm.length !== stopCount) throw new Error(`Expected ${stopCount} legs, got ${legsKm.length}`);
  const out = new Array<number>(stopCount).fill(0);
  if (campusAtEnd) {
    // waypoints: s0 … s(n−1), campus. Leg i joins s(i) and s(i+1) (the last leg joins s(n−1) and campus).
    let acc = 0;
    for (let i = stopCount - 1; i >= 0; i--) {
      acc += legsKm[i];
      out[i] = Math.round(acc * 1000);
    }
  } else {
    // waypoints: campus, s0 … s(n−1). Leg i joins waypoint i and i+1, so leg 0 is campus → s0.
    let acc = 0;
    for (let i = 0; i < stopCount; i++) {
      acc += legsKm[i];
      out[i] = Math.round(acc * 1000);
    }
  }
  return out;
}

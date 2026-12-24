/**
 * Money helpers for fares (pure; no database). Money is in paise.
 * The price of a ride is the per-trip fare of the student's zone: see ./zone-fare.ts (zoneTripFarePaise) and SQL
 * ride_fare() in migration 20270129_zone_trip_fare_pricing.sql. The old distance formula (computeFare / SQL
 * fare_for) is gone; stop distances are still worked out for history (fare_holds.distance_m) and route data.
 */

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

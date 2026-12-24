/**
 * Fuel prices and the cost of a refuel (pure, client-safe). Money is in paise (integer).
 * A price is set per campus and fuel type from a date (fuel_prices); the one in effect on a day is the latest
 * with effective_from ≤ that day. A bill amount entered on a refuel wins over litres × price.
 */
export const FUEL_TYPES = ["DIESEL", "PETROL", "CNG", "EV"] as const;
export type FuelType = (typeof FUEL_TYPES)[number];
export const FUEL_TYPE_LABELS: Record<FuelType, string> = { DIESEL: "Diesel", PETROL: "Petrol", CNG: "CNG", EV: "Electric" };

export interface FuelPrice {
  campusId: string;
  fuelType: string;
  pricePaisePerL: number;
  /** YYYY-MM-DD (IST calendar day). */
  effectiveFrom: string;
}

/** IST calendar day (YYYY-MM-DD) of an ISO time. */
export function istDay(iso: string | number | Date): string {
  const ms = typeof iso === "number" ? iso : new Date(iso).getTime();
  return new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10);
}

/** The price in effect on `day` for a campus and fuel type, or null when none was set by then. */
export function priceOn(prices: FuelPrice[], campusId: string | null | undefined, fuelType: string | null | undefined, day: string): FuelPrice | null {
  if (!campusId || !fuelType) return null;
  let best: FuelPrice | null = null;
  for (const p of prices) {
    if (p.campusId !== campusId || p.fuelType !== fuelType || p.effectiveFrom > day) continue;
    if (!best || p.effectiveFrom > best.effectiveFrom) best = p;
  }
  return best;
}

export interface RefuelForCost {
  at: string;
  litres: number | null;
  billPaise: number | null;
  /** The bus's campus and fuel type. */
  campusId: string | null;
  fuelType: string | null;
}

/** Bill amount if entered; else litres × the price in effect on the refuel's IST day; else null ("Price not set"). */
export function refuelCost(event: RefuelForCost, prices: FuelPrice[]): number | null {
  if (event.billPaise != null && event.billPaise > 0) return Math.round(event.billPaise);
  if (event.litres == null || !(event.litres > 0)) return null;
  const p = priceOn(prices, event.campusId, event.fuelType, istDay(event.at));
  return p ? Math.round(event.litres * p.pricePaisePerL) : null;
}

/** "₹1,234.50" from paise; null → null (the screen shows "Price not set"). */
export function rupees(paise: number | null | undefined, opts: { decimals?: boolean } = {}): string | null {
  if (paise == null || !Number.isFinite(paise)) return null;
  const decimals = opts.decimals ?? paise % 100 !== 0;
  return `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: decimals ? 2 : 0, maximumFractionDigits: decimals ? 2 : 0 })}`;
}

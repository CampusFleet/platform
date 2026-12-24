/**
 * Per-bus IST-day fuel totals, anomalies, month forecast and cost split (pure, client-safe).
 * Written nightly to bus_fuel_days by src/lib/fuel/daily-server.ts; read by the fuel summary.
 */
import { priceOn, type FuelPrice } from "./cost";

export interface DayReading {
  at: string;
  fuelL: number | null;
  odometerKm: number | null;
}
export interface DayEvent {
  at: string;
  kind: "REFUEL" | "DROP";
  litres: number | null;
  billPaise: number | null;
}
export interface DayInput {
  day: string;
  bus: { campusId: string | null; fuelType: string | null };
  /** The last reading before the day (start values), may be null. */
  before: DayReading | null;
  /** Readings of the day, any order. */
  readings: DayReading[];
  /** Refuel / drop events of the day. */
  events: DayEvent[];
  /** km of the day's runs from the routes (fallback when there is no odometer), null when unknown. */
  plannedKm: number | null;
  prices: FuelPrice[];
}
export interface DayTotals {
  km: number | null;
  kmSource: "ODOMETER" | "PLANNED" | null;
  litresUsed: number | null;
  refuelLitres: number;
  dropLitres: number;
  kmpl: number | null;
  costPaise: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Fuel used below this (litres) gives no km/L (one reading's noise would make a huge number). */
const MIN_LITRES_FOR_KMPL = 1;

export function aggregateFuelDay(input: DayInput): DayTotals {
  const rows = [...(input.before ? [input.before] : []), ...[...input.readings].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))];
  const odo = rows.filter((r) => r.odometerKm != null) as (DayReading & { odometerKm: number })[];
  const fuel = rows.filter((r) => r.fuelL != null) as (DayReading & { fuelL: number })[];

  let km: number | null = null;
  let kmSource: DayTotals["kmSource"] = null;
  if (odo.length >= 2) {
    const d = odo[odo.length - 1].odometerKm - odo[0].odometerKm;
    if (d >= 0) {
      km = r2(d);
      kmSource = "ODOMETER";
    }
  }
  if (km == null && input.plannedKm != null && input.plannedKm > 0) {
    km = r2(input.plannedKm);
    kmSource = "PLANNED";
  }

  const refuels = input.events.filter((e) => e.kind === "REFUEL");
  const drops = input.events.filter((e) => e.kind === "DROP");
  const refuelLitres = r2(refuels.reduce((s, e) => s + (e.litres ?? 0), 0));
  const dropLitres = r2(drops.reduce((s, e) => s + (e.litres ?? 0), 0));

  let litresUsed: number | null = null;
  if (fuel.length >= 2) {
    const used = fuel[0].fuelL - fuel[fuel.length - 1].fuelL + refuelLitres - dropLitres;
    // A clearly negative total is bad data (a refuel the level missed, sensor fault): unknown, not a fake 0.
    litresUsed = used >= 0 ? r2(used) : used > -1 ? 0 : null;
  }
  const kmpl = km != null && km > 0 && litresUsed != null && litresUsed >= MIN_LITRES_FOR_KMPL ? r2(km / litresUsed) : null;

  // Price per litre of the day: what was paid at today's billed refuels, else the price list.
  let costPaise: number | null = null;
  if (litresUsed != null) {
    const billed = refuels.filter((e) => e.billPaise != null && e.billPaise > 0 && e.litres != null && e.litres > 0);
    const paid = billed.reduce((s, e) => s + (e.billPaise as number), 0);
    const paidL = billed.reduce((s, e) => s + (e.litres as number), 0);
    const listed = priceOn(input.prices, input.bus.campusId, input.bus.fuelType, input.day);
    const perL = paidL > 0 ? paid / paidL : listed?.pricePaisePerL ?? null;
    costPaise = perL != null ? Math.round(litresUsed * perL) : null;
  }
  return { km, kmSource, litresUsed, refuelLitres, dropLitres, kmpl, costPaise };
}

export function median(values: number[]): number | null {
  const v = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export const ANOMALY_RULES = Object.freeze({ belowPct: 15, minHistoryDays: 7 });

/**
 * A day's km/L more than 15% below the bus's 30-day median (needs ≥ 7 earlier days with km/L); before that,
 * more than 15% below the bus's expected km/L when set. No km/L → not an anomaly.
 */
export function fuelAnomaly(kmpl: number | null, history: number[], expectedKmpl: number | null): { anomaly: boolean; reason: string | null } {
  if (kmpl == null) return { anomaly: false, reason: null };
  const limit = 1 - ANOMALY_RULES.belowPct / 100;
  const pct = (base: number) => Math.round((1 - kmpl / base) * 100);
  if (history.length >= ANOMALY_RULES.minHistoryDays) {
    const m = median(history) as number;
    if (kmpl < m * limit) return { anomaly: true, reason: `${kmpl.toFixed(2)} km/L is ${pct(m)}% below this bus's 30-day median of ${m.toFixed(2)} km/L` };
    return { anomaly: false, reason: null };
  }
  if (expectedKmpl != null && expectedKmpl > 0 && kmpl < expectedKmpl * limit)
    return { anomaly: true, reason: `${kmpl.toFixed(2)} km/L is ${pct(expectedKmpl)}% below the expected ${expectedKmpl.toFixed(2)} km/L` };
  return { anomaly: false, reason: null };
}

/**
 * Rest-of-month cost: avg daily km (last 30 days) × remaining days ÷ median km/L × current price.
 * null when any input is unknown (no km, no km/L or no price).
 */
export function forecastRemainingPaise(p: { avgDailyKm: number | null; remainingDays: number; medianKmpl: number | null; pricePaisePerL: number | null }): number | null {
  if (p.remainingDays <= 0) return 0;
  if (p.avgDailyKm == null || p.medianKmpl == null || !(p.medianKmpl > 0) || p.pricePaisePerL == null) return null;
  return Math.round(((p.avgDailyKm * p.remainingDays) / p.medianKmpl) * p.pricePaisePerL);
}

export interface BusDayCost {
  busId: number;
  day: string;
  costPaise: number | null;
}
export interface DayRun {
  busId: number;
  day: string;
  routeId: string | null;
  /** The route's length (routes.total_distance_km); null/0 = unknown. */
  km: number | null;
}
export const NO_RUN = "__none__";

/**
 * Split each bus-day's cost over that day's runs by their km share. A bus-day without runs with a known length
 * goes to NO_RUN ("Not on a run").
 */
export function splitCostByRoute(costs: BusDayCost[], runs: DayRun[]): Map<string, number> {
  const byBusDay = new Map<string, DayRun[]>();
  for (const r of runs) {
    if (!r.routeId || !(r.km != null && r.km > 0)) continue;
    const k = `${r.busId}|${r.day}`;
    (byBusDay.get(k) ?? byBusDay.set(k, []).get(k)!).push(r);
  }
  const out = new Map<string, number>();
  const add = (k: string, v: number) => out.set(k, (out.get(k) ?? 0) + v);
  for (const c of costs) {
    if (c.costPaise == null || c.costPaise <= 0) continue;
    const list = byBusDay.get(`${c.busId}|${c.day}`) ?? [];
    const total = list.reduce((s, r) => s + (r.km as number), 0);
    if (total <= 0) {
      add(NO_RUN, c.costPaise);
      continue;
    }
    for (const r of list) add(r.routeId as string, (c.costPaise * (r.km as number)) / total);
  }
  for (const [k, v] of Array.from(out.entries())) out.set(k, Math.round(v));
  return out;
}

/** Split route costs over fee zones by the route's stops in each zone; routes without zoned stops go to NO_ZONE ("Not zoned"). */
export const NO_ZONE = "__nozone__";
export function splitRouteCostByZone(routeCosts: Map<string, number>, routeStopZones: Map<string, (string | null)[]>): Map<string, number> {
  const out = new Map<string, number>();
  const add = (k: string, v: number) => out.set(k, (out.get(k) ?? 0) + v);
  for (const [routeId, paise] of Array.from(routeCosts.entries())) {
    if (routeId === NO_RUN) continue;
    const zones = (routeStopZones.get(routeId) ?? []).filter((z): z is string => Boolean(z));
    if (zones.length === 0) {
      add(NO_ZONE, paise);
      continue;
    }
    for (const z of zones) add(z, paise / zones.length);
  }
  for (const [k, v] of Array.from(out.entries())) out.set(k, Math.round(v));
  return out;
}

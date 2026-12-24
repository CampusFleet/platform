/**
 * Nightly fuel totals (server-only). GET /api/cron/fuel-daily (pg_cron 00:30 IST, migration 20270130):
 * one bus_fuel_days row per bus for the IST day (default: yesterday), written in one call to
 * save_bus_fuel_days, then readings older than 400 days are deleted.
 */
import { supabaseAdmin } from "@/lib/supabaseClient";
import { istDay } from "./cost";
import { aggregateFuelDay, fuelAnomaly, type DayEvent, type DayReading } from "./daily";
import { loadDayRuns, loadFuelDays, loadPrices, selectAll } from "./server";

const db = supabaseAdmin as any;
export const READING_RETENTION_DAYS = 400;
const n = (v: unknown): number | null => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const addDays = (day: string, d: number) => new Date(Date.parse(`${day}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);

export interface FuelDailyResult {
  day: string;
  buses: number;
  rows: number;
  anomalies: number;
  purged: number | null;
  errors: string[];
}

export async function runFuelDaily(day: string = addDays(istDay(Date.now()), -1)): Promise<FuelDailyResult> {
  const out: FuelDailyResult = { day, buses: 0, rows: 0, anomalies: 0, purged: null, errors: [] };
  const startIso = new Date(Date.parse(`${day}T00:00:00+05:30`)).toISOString();
  const endIso = new Date(Date.parse(`${day}T00:00:00+05:30`) + 86_400_000).toISOString();
  const { data: busRows, error } = await db.from("buses").select("id, campus_id, fuel_type, expected_kmpl");
  if (error) {
    out.errors.push(`buses: ${error.message}`);
    return out;
  }
  const buses = (busRows || []) as any[];
  out.buses = buses.length;
  const busIds = buses.map((b) => Number(b.id));
  const campusIds = Array.from(new Set(buses.map((b) => b.campus_id).filter(Boolean))) as string[];
  const [readings, events, runs, prices, history] = await Promise.all([
    selectAll<any>((a, b) => db.from("bus_fuel_readings").select("bus_id, at, fuel_l, odometer_km").gte("at", startIso).lt("at", endIso).order("at").range(a, b)),
    selectAll<any>((a, b) => db.from("fuel_events").select("bus_id, at, kind, litres, bill_paise").gte("at", startIso).lt("at", endIso).range(a, b)),
    loadDayRuns(busIds, day, day),
    loadPrices(campusIds),
    loadFuelDays(busIds, addDays(day, -30), addDays(day, -1)),
  ]);
  const readingsBy = group(readings, (r) => Number(r.bus_id));
  const eventsBy = group(events, (r) => Number(r.bus_id));
  const plannedBy = new Map<number, number>();
  for (const r of runs) if (r.km != null && r.km > 0) plannedBy.set(r.busId, (plannedBy.get(r.busId) ?? 0) + r.km);
  const rows: Record<string, unknown>[] = [];
  for (const b of buses) {
    const busId = Number(b.id);
    const dayReadings: DayReading[] = (readingsBy.get(busId) ?? []).map((r) => ({ at: r.at, fuelL: n(r.fuel_l), odometerKm: n(r.odometer_km) }));
    const dayEvents: DayEvent[] = (eventsBy.get(busId) ?? []).map((e) => ({ at: e.at, kind: e.kind, litres: n(e.litres), billPaise: n(e.bill_paise) }));
    const planned = plannedBy.get(busId) ?? null;
    if (!dayReadings.length && !dayEvents.length && planned == null) continue;
    let before: DayReading | null = null;
    if (dayReadings.length) {
      const { data } = await db.from("bus_fuel_readings").select("at, fuel_l, odometer_km").eq("bus_id", busId).lt("at", startIso).order("at", { ascending: false }).limit(1).maybeSingle();
      // Only a recent start value (last 2 days); an older one would spread a long gap into this day.
      if (data && Date.parse(startIso) - Date.parse(data.at) <= 2 * 86_400_000) before = { at: data.at, fuelL: n(data.fuel_l), odometerKm: n(data.odometer_km) };
    }
    const t = aggregateFuelDay({ day, bus: { campusId: b.campus_id ?? null, fuelType: b.fuel_type ?? null }, before, readings: dayReadings, events: dayEvents, plannedKm: planned, prices });
    const past = history.filter((h) => h.busId === busId && h.kmpl != null && h.kmSource === "ODOMETER").map((h) => h.kmpl as number);
    const a = t.kmSource === "ODOMETER" ? fuelAnomaly(t.kmpl, past, n(b.expected_kmpl)) : { anomaly: false, reason: null };
    if (a.anomaly) out.anomalies++;
    rows.push({
      bus_id: busId,
      day,
      km: t.km,
      km_source: t.kmSource,
      litres_used: t.litresUsed,
      refuel_litres: t.refuelLitres,
      drop_litres: t.dropLitres,
      kmpl: t.kmpl,
      cost_paise: t.costPaise,
      anomaly: a.anomaly,
      anomaly_reason: a.reason,
    });
  }
  if (rows.length) {
    const { data, error: rpcError } = await db.rpc("save_bus_fuel_days", { p_rows: rows });
    if (rpcError) out.errors.push(`save: ${rpcError.message}`);
    else out.rows = Number(data) || rows.length;
  }
  const cutoff = new Date(Date.now() - READING_RETENTION_DAYS * 86_400_000).toISOString();
  const { count, error: purgeError } = await db.from("bus_fuel_readings").delete({ count: "exact" }).lt("at", cutoff);
  if (purgeError) out.errors.push(`purge: ${purgeError.message}`);
  else out.purged = count ?? 0;
  return out;
}

function group<T>(rows: T[], key: (r: T) => number): Map<number, T[]> {
  const m = new Map<number, T[]>();
  for (const r of rows) (m.get(key(r)) ?? m.set(key(r), []).get(key(r))!).push(r);
  return m;
}

/**
 * "Your bus reaches your stop in 10 / 5 minutes" (pure, client-safe; tests in src/test/arrival-calls.test.ts).
 *
 * Inbound shifts (HOME_TO_CAMPUS) only. `currentStopIndex` is trips.current_stop_index: the last stop the bus
 * reached (0 at start; the driver app moves it on within 150 m of the next stop). Only stops after it are ahead.
 *
 * Minutes to a stop = bus → next stop (straight line × road factor ÷ speed) + planned road time between the
 * next stop and that stop (route stop offsets when known, else straight-line legs at city speed + 1 min dwell).
 */
export interface ArrivalStop {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
}

export const ARRIVAL_NOTICE_MIN = 10;
export const ARRIVAL_CALL_MIN = 5;
const ROAD_FACTOR = 1.35;
const CITY_KMH = 22;
const DWELL_MIN = 1;

export function haversineKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const R = 6371;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) ** 2 + Math.cos((a.latitude * Math.PI) / 180) * Math.cos((b.latitude * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

/** Speed to plan with: the GPS speed while moving (12–50 km/h), else city speed. */
export function planningKmh(speedKmh: number | null | undefined): number {
  const v = Number(speedKmh);
  return Number.isFinite(v) && v >= 8 ? Math.min(50, Math.max(12, v)) : CITY_KMH;
}

const legMin = (a: ArrivalStop, b: ArrivalStop) => (haversineKm(a, b) * ROAD_FACTOR * 60) / CITY_KMH + DWELL_MIN;

/** Minutes until the bus reaches each stop ahead of it (stops after `currentStopIndex`). */
export function minutesToStopsAhead(
  stops: ArrivalStop[],
  currentStopIndex: number,
  bus: { latitude: number; longitude: number; speedKmh?: number | null },
  offsets?: number[] | null
): { stopId: string; stopName: string; minutes: number }[] {
  const next = Math.max(0, currentStopIndex + 1);
  if (next >= stops.length) return [];
  const toNext = (haversineKm(bus, stops[next]) * ROAD_FACTOR * 60) / planningKmh(bus.speedKmh);
  const useOffsets = Array.isArray(offsets) && offsets.length === stops.length;
  const out: { stopId: string; stopName: string; minutes: number }[] = [];
  let between = 0;
  for (let k = next; k < stops.length; k++) {
    if (k > next) between = useOffsets ? Math.max(0, offsets![k] - offsets![next]) : between + legMin(stops[k - 1], stops[k]);
    out.push({ stopId: stops[k].id, stopName: stops[k].name, minutes: Math.round((toNext + between) * 10) / 10 });
  }
  return out;
}

export type ArrivalLevel = "call" | "notice";

/** Which reminder is due at this ETA: the 5-minute call, the 10-minute notice, or none yet. */
export function arrivalLevel(minutes: number): ArrivalLevel | null {
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes <= ARRIVAL_CALL_MIN + 0.5) return "call";
  if (minutes <= ARRIVAL_NOTICE_MIN + 0.5) return "notice";
  return null;
}

/** Shown and spoken minutes: never "0 minutes". */
export const displayMinutes = (minutes: number) => Math.max(1, Math.round(minutes));

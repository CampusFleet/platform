/**
 * Fuel level tracking from the 1-minute recorder poll (pure, no I/O). Used by src/lib/fuel/poll.ts.
 * - `shouldStoreReading`: write a bus_fuel_readings row only when something changed or 15 min passed.
 * - `detectFuelEvents`: REFUEL / DROP from the level and the recorder's fuel alarms (46 add, 47 reduce).
 * Level changes while the bus is moving are ignored: fuel sloshes in the tank by several litres on a slope or
 * under braking, so only stops (speed ≈ 0 or engine off) count.
 */
export interface StoredReading {
  at: string;
  fuelL: number | null;
  odometerKm: number | null;
  engineOn: boolean | null;
}

export const READING_RULES = Object.freeze({
  minFuelChangeL: 0.5,
  minOdometerChangeKm: 1,
  maxGapMs: 15 * 60_000,
});

/** True when this poll's values must be saved (compared with the last saved reading). */
export function shouldStoreReading(last: StoredReading | null, cur: StoredReading): boolean {
  if (cur.fuelL == null && cur.odometerKm == null && cur.engineOn == null) return false; // nothing to store
  if (!last) return true;
  const ms = Date.parse(cur.at) - Date.parse(last.at);
  if (!Number.isFinite(ms) || ms >= READING_RULES.maxGapMs) return true;
  if ((last.fuelL == null) !== (cur.fuelL == null)) return true;
  if (last.fuelL != null && cur.fuelL != null && Math.abs(cur.fuelL - last.fuelL) >= READING_RULES.minFuelChangeL) return true;
  if ((last.odometerKm == null) !== (cur.odometerKm == null)) return true;
  if (last.odometerKm != null && cur.odometerKm != null && Math.abs(cur.odometerKm - last.odometerKm) >= READING_RULES.minOdometerChangeKm) return true;
  if (last.engineOn !== cur.engineOn) return true;
  return false;
}

export const EVENT_RULES = Object.freeze({
  /** A rise or fall bigger than this (litres) is an event. */
  minEventL: 5,
  /** A level drop counts only when it happened within this window while stopped. */
  dropWindowMs: 10 * 60_000,
  /** Below this speed (km/h) the bus is stopped. */
  stoppedKmh: 3,
  /** A poll gap longer than this (recorder switched off) is compared as one step when the bus did not move. */
  gapMs: 10 * 60_000,
  /** "Did not move" during a gap: odometer change below this (km). */
  gapMaxMoveKm: 1,
  /** Alarm and level events of the same kind within this time are one event. */
  mergeMs: 15 * 60_000,
});

/** Recorder fuel alarm types (src/lib/mdvr/alarm-types.ts). */
export const FUEL_ALARM_REFUEL = 46;
export const FUEL_ALARM_DROP = 47;

export interface FuelSample {
  at: string;
  fuelL: number | null;
  odometerKm: number | null;
  engineOn: boolean | null;
  speedKmh: number | null;
  latitude: number | null;
  longitude: number | null;
}
export interface FuelAlarm {
  type: number;
  at: string | null;
  latitude: number | null;
  longitude: number | null;
}
export interface LevelPoint {
  at: string;
  fuelL: number;
}
/** Small per-bus memory between polls (kept in Redis by poll.ts). */
export interface FuelTrack {
  /** Previous poll's sample (any age). */
  prev: { at: string; fuelL: number | null; odometerKm: number | null } | null;
  /** Lowest level of the current stop (for refuels), null while moving. */
  stopLow: LevelPoint | null;
  /** Levels of the current stop in the last 10 minutes (for drops). */
  window: LevelPoint[];
}
export const EMPTY_TRACK: FuelTrack = Object.freeze({ prev: null, stopLow: null, window: [] }) as FuelTrack;

export interface DetectedFuelEvent {
  kind: "REFUEL" | "DROP";
  at: string;
  litres: number | null;
  fuelBefore: number | null;
  fuelAfter: number | null;
  latitude: number | null;
  longitude: number | null;
  source: "ALARM" | "LEVEL";
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const isStopped = (s: FuelSample) => s.engineOn === false || (s.speedKmh != null && s.speedKmh < EVENT_RULES.stoppedKmh);

/**
 * Events found by this poll, and the memory for the next one.
 * - REFUEL: level rose more than 5 L during a stop (against the stop's lowest level), or alarm 46.
 * - DROP: level fell more than 5 L within 10 minutes during a stop, or alarm 47.
 * - A long gap (recorder off, e.g. overnight) is one step: a rise / fall over 5 L with the odometer moving less
 *   than 1 km is a REFUEL / DROP at the time of the last reading before the gap.
 * - Moving: level changes are ignored (slosh) and the stop memory is cleared.
 * An event's `at` is when the change started, so repeated polls of the same refuel keep the same key and only
 * grow `litres` (poll.ts upserts on (bus_id, kind, at)).
 */
export function detectFuelEvents(
  prevTrack: FuelTrack | null,
  cur: FuelSample,
  alarms: FuelAlarm[] = []
): { events: DetectedFuelEvent[]; track: FuelTrack } {
  const track: FuelTrack = prevTrack ? { prev: prevTrack.prev, stopLow: prevTrack.stopLow, window: [...prevTrack.window] } : { prev: null, stopLow: null, window: [] };
  const nowMs = Date.parse(cur.at);
  const level: DetectedFuelEvent[] = [];
  const prev = track.prev;
  const gapMs = prev ? nowMs - Date.parse(prev.at) : 0;

  if (cur.fuelL != null && prev && prev.fuelL != null && gapMs > EVENT_RULES.gapMs) {
    // Recorder was off: compare across the gap if the bus did not move.
    const moved = prev.odometerKm != null && cur.odometerKm != null ? Math.abs(cur.odometerKm - prev.odometerKm) : null;
    if (moved != null && moved < EVENT_RULES.gapMaxMoveKm) {
      const d = cur.fuelL - prev.fuelL;
      if (Math.abs(d) > EVENT_RULES.minEventL)
        level.push({ kind: d > 0 ? "REFUEL" : "DROP", at: prev.at, litres: round2(Math.abs(d)), fuelBefore: prev.fuelL, fuelAfter: cur.fuelL, latitude: cur.latitude, longitude: cur.longitude, source: "LEVEL" });
    }
    track.stopLow = null;
    track.window = [];
  }

  if (cur.fuelL != null && isStopped(cur)) {
    const point = { at: cur.at, fuelL: cur.fuelL };
    if (level.length === 0) {
      // Refuel: against the lowest level of this stop.
      if (!track.stopLow || cur.fuelL < track.stopLow.fuelL) track.stopLow = point;
      const rise = cur.fuelL - track.stopLow.fuelL;
      if (rise > EVENT_RULES.minEventL)
        level.push({ kind: "REFUEL", at: track.stopLow.at, litres: round2(rise), fuelBefore: track.stopLow.fuelL, fuelAfter: cur.fuelL, latitude: cur.latitude, longitude: cur.longitude, source: "LEVEL" });
      // Drop: against the highest level of the last 10 minutes of this stop.
      track.window = track.window.filter((p) => nowMs - Date.parse(p.at) <= EVENT_RULES.dropWindowMs);
      const high = track.window.reduce<LevelPoint | null>((h, p) => (!h || p.fuelL > h.fuelL ? p : h), null);
      if (high && high.fuelL - cur.fuelL > EVENT_RULES.minEventL)
        level.push({ kind: "DROP", at: high.at, litres: round2(high.fuelL - cur.fuelL), fuelBefore: high.fuelL, fuelAfter: cur.fuelL, latitude: cur.latitude, longitude: cur.longitude, source: "LEVEL" });
      track.window.push(point);
    } else {
      track.stopLow = point;
      track.window = [point];
    }
  } else if (cur.fuelL != null) {
    // Moving: forget the stop (slosh is not a refuel or a theft).
    track.stopLow = null;
    track.window = [];
  }
  track.prev = { at: cur.at, fuelL: cur.fuelL, odometerKm: cur.odometerKm };

  // Alarms: one event per alarm; when the level saw the same kind, the level event gets the alarm's time and source.
  const out: DetectedFuelEvent[] = [...level];
  for (const a of alarms) {
    const kind = a.type === FUEL_ALARM_REFUEL ? "REFUEL" : a.type === FUEL_ALARM_DROP ? "DROP" : null;
    if (!kind) continue;
    const at = a.at && Number.isFinite(Date.parse(a.at)) ? new Date(a.at).toISOString() : cur.at;
    const same = out.find((e) => e.kind === kind && Math.abs(Date.parse(e.at) - Date.parse(at)) <= EVENT_RULES.mergeMs);
    if (same) {
      same.source = "ALARM";
      same.latitude = a.latitude ?? same.latitude;
      same.longitude = a.longitude ?? same.longitude;
      continue;
    }
    out.push({ kind, at, litres: null, fuelBefore: null, fuelAfter: cur.fuelL, latitude: a.latitude ?? cur.latitude, longitude: a.longitude ?? cur.longitude, source: "ALARM" });
  }
  return { events: out, track };
}

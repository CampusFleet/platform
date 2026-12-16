import { isInside, type FleetArea } from "./areas";
/**
 * Arriving at and leaving an area (Task 3 of the fleet plan), safe for the browser and the server. Pure (tested in
 * src/test/fleet-zones.test.ts). One `ZoneTrack` per bus and area, fed every GPS reading of the bus.
 *
 * Arrive: inside the area (widened by GPS accuracy, at most +50 m) AND either slow (under 5 km/h) or inside for
 *         60 s ("dwell", so a bus driving past does not count). Readings worse than 150 m never arrive.
 * Leave:  outside the area plus a 50 m buffer for 2 readings in a row (one jumpy reading does not count).
 */
export const DWELL_SECONDS = 60;
export const SLOW_KMH = 5;
export const MAX_ARRIVAL_ACCURACY_M = 150;
export const LEAVE_BUFFER_M = 50;
export const LEAVE_READINGS = 2;

export interface ZoneTrack {
  inside: boolean;
  /** First reading inside while not yet arrived (ms). */
  candidateSince: number | null;
  /** When the arrival counts from (ms). */
  enteredAt: number | null;
  outsideCount: number;
}
export const EMPTY_TRACK: ZoneTrack = { inside: false, candidateSince: null, enteredAt: null, outsideCount: 0 };

export interface GpsReading {
  latitude: number;
  longitude: number;
  /** metres; null = unknown (treated as 0) */
  accuracyM: number | null;
  speedKmh: number | null;
  /** ms since epoch */
  at: number;
}

export type ZoneEvent = { type: "ENTER"; at: number } | { type: "LEAVE"; at: number } | null;

export function stepZone(prev: ZoneTrack | undefined, area: Pick<FleetArea, "latitude" | "longitude" | "radiusM" | "polygon">, r: GpsReading): { track: ZoneTrack; event: ZoneEvent } {
  const t = prev || EMPTY_TRACK;
  if (!Number.isFinite(r.latitude) || !Number.isFinite(r.longitude)) return { track: t, event: null };
  const acc = Math.max(0, Number(r.accuracyM) || 0);
  if (!t.inside) {
    if (acc > MAX_ARRIVAL_ACCURACY_M) return { track: t, event: null };
    if (!isInside(area, r.latitude, r.longitude, acc)) return { track: { ...t, candidateSince: null }, event: null };
    const since = t.candidateSince ?? r.at;
    const slow = r.speedKmh != null && Number(r.speedKmh) < SLOW_KMH;
    if (slow || r.at - since >= DWELL_SECONDS * 1000) {
      return { track: { inside: true, candidateSince: null, enteredAt: since, outsideCount: 0 }, event: { type: "ENTER", at: since } };
    }
    return { track: { ...t, candidateSince: since }, event: null };
  }
  // Inside: only a clear exit counts.
  if (isInside(area, r.latitude, r.longitude, acc, LEAVE_BUFFER_M)) return { track: { ...t, outsideCount: 0 }, event: null };
  if (acc > MAX_ARRIVAL_ACCURACY_M) return { track: t, event: null }; // too rough to prove it left
  const outs = t.outsideCount + 1;
  if (outs >= LEAVE_READINGS) return { track: { ...EMPTY_TRACK }, event: { type: "LEAVE", at: r.at } };
  return { track: { ...t, outsideCount: outs }, event: null };
}

/** Runs every area for one reading; areas the bus is far from (over 5 km) are skipped unless it is inside them. */
export function stepZones(
  tracks: Record<string, ZoneTrack>,
  areas: (FleetArea & { key: string })[],
  r: GpsReading
): { tracks: Record<string, ZoneTrack>; events: { key: string; area: FleetArea; event: NonNullable<ZoneEvent> }[] } {
  const next: Record<string, ZoneTrack> = {};
  const events: { key: string; area: FleetArea; event: NonNullable<ZoneEvent> }[] = [];
  for (const a of areas) {
    const prev = tracks[a.key];
    if (!prev?.inside && !prev?.candidateSince && !isInside(a, r.latitude, r.longitude, 0, 5000)) continue;
    const { track, event } = stepZone(prev, a, r);
    if (track.inside || track.candidateSince != null || track.outsideCount) next[a.key] = track;
    if (event) events.push({ key: a.key, area: a, event });
  }
  return { tracks: next, events };
}

/** Unique key per area (gate and parking of one campus are separate areas). */
export const areaKey = (a: Pick<FleetArea, "kind" | "id">) => `${a.kind}:${a.id}`;

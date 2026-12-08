import { alarmName, classifyAlarm, type AlarmKind } from "./alarm-types";
import { calculateDistanceKm } from "@/lib/utils";

/**
 * Which recorder alarms reach managers, and the words used (pure, no I/O). Used by sync.ts recordAlarms.
 * Tests: src/test/mdvr-alarm-types.test.ts.
 *
 * - informational alarms are never sent.
 * - critical alarms are sent at once, one per alarm type per poll.
 * - normal alarms: one per poll per type, and at most one per bus per type per hour. The hour is held by the
 *   Redis key `alarmDedupeKey()` (SET NX EX 3600).
 */
export const ALARM_DEDUPE_SECONDS = 60 * 60;

export function alarmDedupeKey(busId: number, type: number): string {
  return `mdvr:alarm-notified:${busId}:${type}`;
}

export interface FreshAlarm {
  guid: string;
  type: number;
  /** ISO time of the alarm (null when the recorder did not send one). */
  alarmAt: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface PlannedAlarm extends FreshAlarm {
  kind: Exclude<AlarmKind, "informational">;
  name: string;
}

const atMs = (a: FreshAlarm) => (a.alarmAt ? new Date(a.alarmAt).getTime() || 0 : 0);

/** Drop informational alarms and keep the latest alarm of each type. Critical alarms come first. */
export function planAlarmNotifications(fresh: FreshAlarm[]): PlannedAlarm[] {
  const latest = new Map<number, FreshAlarm>();
  for (const a of fresh) {
    if (classifyAlarm(a.type) === "informational") continue;
    const prev = latest.get(a.type);
    if (!prev || atMs(a) >= atMs(prev)) latest.set(a.type, a);
  }
  const out: PlannedAlarm[] = Array.from(latest.values()).map((a) => ({
    ...a,
    kind: classifyAlarm(a.type) as PlannedAlarm["kind"],
    name: alarmName(a.type),
  }));
  return out.sort((x, y) => (x.kind === y.kind ? atMs(y) - atMs(x) : x.kind === "critical" ? -1 : 1));
}

/** "HH:MM" in IST (24-hour) for an ISO time; the current time when missing or invalid. */
export function istClock(iso: string | null | undefined, now: Date = new Date()): string {
  const d = iso ? new Date(iso) : now;
  const t = Number.isFinite(d.getTime()) ? d : now;
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(t);
}

export function busLabel(busNumber: number | null | undefined): string {
  return busNumber != null ? `Bus ${busNumber}` : "a bus";
}

/** "<name> on Bus N at HH:MM (IST)[, near place][ · 3 times in the last hour]". */
export function alarmMessage(input: { name: string; busNumber: number | null; alarmAt: string | null; place?: string | null; countLastHour?: number; now?: Date }): string {
  let msg = `${input.name} on ${busLabel(input.busNumber)} at ${istClock(input.alarmAt, input.now)} (IST)`;
  if (input.place) msg += `, near ${input.place}`;
  if (input.countLastHour && input.countLastHour > 1) msg += ` · ${input.countLastHour} times in the last hour`;
  return msg;
}

export function alarmTitle(name: string, busNumber: number | null): string {
  const label = busNumber != null ? `Bus ${busNumber}` : "A bus";
  return `${label}: ${name}`;
}

/** Name of the closest stop within `maxKm` of the alarm position, or null. */
export function nearestPlace(
  lat: number | null,
  lng: number | null,
  stops: { name: string | null; latitude: number | null; longitude: number | null }[],
  maxKm = 2
): string | null {
  if (lat == null || lng == null) return null;
  let best: { name: string; km: number } | null = null;
  for (const s of stops) {
    if (!s.name || s.latitude == null || s.longitude == null) continue;
    const km = calculateDistanceKm(lat, lng, Number(s.latitude), Number(s.longitude));
    if (km <= maxKm && (!best || km < best.km)) best = { name: s.name, km };
  }
  return best?.name ?? null;
}

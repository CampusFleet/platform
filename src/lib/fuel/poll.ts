/**
 * Fuel from the 1-minute recorder poll (server-only). Called by src/lib/mdvr/sync.ts pollMdvr for every online
 * recorder with its CMSV6 status and the alarms stored in this poll.
 * - bus_fuel_readings: written only when the level moved ≥ 0.5 L, the odometer ≥ 1 km, the ignition changed or
 *   15 min passed (track.ts shouldStoreReading). The last stored reading and the detector memory are kept in
 *   Redis `fuel:state:<busId>` (3 days), so the poll does not read the database every minute. Without Redis it
 *   reads the bus's latest row instead (and level events across polls are not detected).
 * - fuel_events: REFUEL / DROP from track.ts detectFuelEvents, upserted on (bus_id, kind, at); an event of the
 *   same kind within 15 minutes is updated instead of added. A new DROP notifies the bus campus's transport admins and transport managers.
 */
import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheGet, cacheSet } from "@/lib/redis";
import { notifyUsers } from "@/lib/notifications/notify";
import { FUEL_ALERT_ROLES, fuelAlertRecipients, managerFuelEventUrl } from "./access";
import { istClock } from "@/lib/mdvr/alarm-notify";
import type { Cmsv6Status } from "@/lib/mdvr/cmsv6";
import type { FreshAlarm } from "@/lib/mdvr/alarm-notify";
import {
  EMPTY_TRACK,
  EVENT_RULES,
  FUEL_ALARM_DROP,
  FUEL_ALARM_REFUEL,
  detectFuelEvents,
  shouldStoreReading,
  type DetectedFuelEvent,
  type FuelTrack,
  type StoredReading,
} from "./track";

const db = supabaseAdmin as any; // new fuel tables: typed in database.types.ts, cast like the other poller writes
export const FUEL_STATE_KEY = (busId: number) => `fuel:state:${busId}`;
const STATE_TTL_S = 3 * 24 * 3600;
interface FuelState {
  stored: StoredReading | null;
  track: FuelTrack;
}

/** Web page of one fuel event (also opened by the phone app from the push). */
export const fuelEventUrl = (eventId: string) => `/transport-admin/fuel?tab=events&event=${encodeURIComponent(eventId)}`;

export async function recordFuel(
  bus: { busId: number; busNumber: number | null },
  s: Pick<Cmsv6Status, "online" | "fuelLitres" | "odometerKm" | "engineOn" | "speedKmh" | "latitude" | "longitude">,
  alarms: FreshAlarm[] = [],
  now = new Date()
): Promise<{ stored: boolean; events: number }> {
  const fuelAlarms = alarms.filter((a) => a.type === FUEL_ALARM_REFUEL || a.type === FUEL_ALARM_DROP);
  if (!s.online) return { stored: false, events: 0 };
  if (s.fuelLitres == null && s.odometerKm == null && s.engineOn == null && fuelAlarms.length === 0) return { stored: false, events: 0 };
  const at = now.toISOString();
  const state = (await cacheGet<FuelState>(FUEL_STATE_KEY(bus.busId)).catch(() => null)) ?? { stored: await latestStored(bus.busId), track: EMPTY_TRACK };
  const reading: StoredReading = { at, fuelL: s.fuelLitres, odometerKm: s.odometerKm, engineOn: s.engineOn };
  let stored = false;
  if (shouldStoreReading(state.stored, reading)) {
    const { error } = await db.from("bus_fuel_readings").insert({ bus_id: bus.busId, at, fuel_l: reading.fuelL, odometer_km: reading.odometerKm, engine_on: reading.engineOn });
    if (error) throw new Error(`fuel reading: ${error.message}`);
    state.stored = reading;
    stored = true;
  }
  const { events, track } = detectFuelEvents(
    state.track,
    { at, fuelL: s.fuelLitres, odometerKm: s.odometerKm, engineOn: s.engineOn, speedKmh: s.speedKmh, latitude: s.latitude, longitude: s.longitude },
    fuelAlarms.map((a) => ({ type: a.type, at: a.alarmAt, latitude: a.latitude, longitude: a.longitude }))
  );
  state.track = track;
  await cacheSet(FUEL_STATE_KEY(bus.busId), state, STATE_TTL_S, false).catch(() => false);
  let added = 0;
  for (const e of events) if (await saveFuelEvent(bus, e)) added++;
  return { stored, events: added };
}

async function latestStored(busId: number): Promise<StoredReading | null> {
  const { data } = await db.from("bus_fuel_readings").select("at, fuel_l, odometer_km, engine_on").eq("bus_id", busId).order("at", { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;
  return { at: new Date(data.at).toISOString(), fuelL: num(data.fuel_l), odometerKm: num(data.odometer_km), engineOn: typeof data.engine_on === "boolean" ? data.engine_on : null };
}
const num = (v: unknown) => (v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** Insert a new event (true) or grow the matching one (false). A new DROP notifies the campus's transport admins. */
async function saveFuelEvent(bus: { busId: number; busNumber: number | null }, e: DetectedFuelEvent): Promise<boolean> {
  const t = Date.parse(e.at);
  const { data: near } = await db
    .from("fuel_events")
    .select("id, litres, source")
    .eq("bus_id", bus.busId)
    .eq("kind", e.kind)
    .gte("at", new Date(t - EVENT_RULES.mergeMs).toISOString())
    .lte("at", new Date(t + EVENT_RULES.mergeMs).toISOString())
    .order("at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (near && near.source === "BILL") {
    // A refuel first known from a bill (no sensor event then): the sensor now confirms it. Keep the row (the bill
    // points at it), take the sensor's litres and source, and re-check the bill against them.
    await db
      .from("fuel_events")
      .update({ source: e.source, ...(e.litres != null ? { litres: e.litres, fuel_after: e.fuelAfter, fuel_before: e.fuelBefore } : {}) })
      .eq("id", near.id);
    const { recheckBillSensor } = await import("./bills-server");
    await recheckBillSensor(near.id, e.litres).catch((err) => console.warn("[fuel] bill re-check failed:", (err as Error)?.message));
    return false;
  }
  if (near) {
    const patch: Record<string, unknown> = {};
    if (e.litres != null && (near.litres == null || Number(near.litres) < e.litres)) Object.assign(patch, { litres: e.litres, fuel_after: e.fuelAfter, ...(e.fuelBefore != null ? { fuel_before: e.fuelBefore } : {}) });
    if (e.source === "ALARM" && near.source !== "ALARM") patch.source = "ALARM";
    if (Object.keys(patch).length) await db.from("fuel_events").update(patch).eq("id", near.id);
    return false;
  }
  const { data: inserted, error } = await db
    .from("fuel_events")
    .upsert(
      { bus_id: bus.busId, at: e.at, kind: e.kind, litres: e.litres, fuel_before: e.fuelBefore, fuel_after: e.fuelAfter, latitude: e.latitude, longitude: e.longitude, source: e.source },
      { onConflict: "bus_id,kind,at", ignoreDuplicates: true }
    )
    .select("id");
  if (error) throw new Error(`fuel event: ${error.message}`);
  const id: string | undefined = (inserted || [])[0]?.id;
  if (!id) return false;
  if (e.kind === "DROP") await notifyDrop(bus, id, e).catch((err) => console.warn("[fuel] drop notify failed:", (err as Error)?.message));
  return true;
}

export function dropMessage(busNumber: number | null, e: Pick<DetectedFuelEvent, "litres" | "at" | "source">): { title: string; message: string } {
  const label = busNumber != null ? `Bus ${busNumber}` : "A bus";
  const amount = e.litres != null ? `${e.litres.toFixed(1)} L` : "fuel";
  const how = e.source === "ALARM" ? "the recorder's fuel alarm" : "the fuel level while the bus was stopped";
  return {
    title: `${label}: fuel dropped`,
    message: `${amount} left the tank at ${istClock(e.at)} (IST), seen from ${how}. Check the bus and mark the event reviewed.`,
  };
}

async function notifyDrop(bus: { busId: number; busNumber: number | null }, eventId: string, e: DetectedFuelEvent) {
  const { data: b } = await db.from("buses").select("campus_id").eq("id", bus.busId).maybeSingle();
  if (!b?.campus_id) return;
  const { data: users } = await db.from("users").select("id, role").in("role", [...FUEL_ALERT_ROLES]).eq("campus_id", b.campus_id);
  const { admins, managers } = fuelAlertRecipients((users || []) as { id: string; role: string }[]);
  const text = dropMessage(bus.busNumber, e);
  const base = { type: "FUEL_DROP", push: { tag: `fuel-drop-${bus.busId}`, data: { kind: "FUEL_DROP", eventId, busId: String(bus.busId) } } };
  if (admins.length) await notifyUsers(admins, { ...text, ...base, url: fuelEventUrl(eventId) });
  // Managers of the campus see the drop on their fuel page; only the transport admin marks it reviewed.
  if (managers.length) await notifyUsers(managers, { ...base, title: text.title, message: text.message.replace("Check the bus and mark the event reviewed.", "Check the bus."), url: managerFuelEventUrl(eventId) });
}

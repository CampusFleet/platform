import { supabaseAdmin } from "@/lib/supabaseClient";
import { recordBusLocation } from "@/lib/telematics/location";
import { newlyLostChannels, type ChannelHealth } from "./channels";
import { runHeadcount, runEmptyBusCheck, runPassiveFaceScan } from "./bus-camera";
import { runSeatCheck } from "./seat-check";
import { autoRunTick } from "@/lib/trips/auto-run-server";
import { notifyUsers } from "@/lib/notifications/notify";
import { redis } from "@/lib/redis";
import { writeAudit, type AuditActor } from "@/lib/audit/log";
import { alarmName } from "./alarm-types";
import { ALARM_DEDUPE_SECONDS, alarmDedupeKey, alarmMessage, alarmTitle, nearestPlace, planAlarmNotifications, type FreshAlarm } from "./alarm-notify";
import { busNumberFromPlate, getAlarms, getDeviceInfo, getStatuses, isCmsv6Configured, listVehicles } from "./cmsv6";
import { recordFuel } from "@/lib/fuel/poll";

/**
 * Lagaam CMSV6 → CampusFleet (server-only). Called every minute by /api/cron/mdvr-poll.
 * - GPS of every linked recorder → the bus's live position (same store as the driver phone).
 * - Recorder status → mdvr_device_config (online, last fix, speed, satellites, network).
 * - Fuel level, odometer and ignition → bus_fuel_readings / fuel_events (src/lib/fuel/poll.ts).
 * - New alarms → mdvr_alarms (once per guid, readable name in description) + notification to managers:
 *   informational alarms are only stored, normal ones at most once per bus per type per hour, critical ones at once
 *   (alarm-types.ts, alarm-notify.ts).
 * Tables: migrations 20261130 + 20261201 (columns are cast until database.types is regenerated).
 */
const db = supabaseAdmin as any;

export interface PollResult {
  configured: boolean;
  buses: number;
  positions: number;
  alarms: number;
  headcounts: number;
  seatChecks: number;
  /** Fuel readings stored / fuel events added (src/lib/fuel/poll.ts). */
  fuelReadings: number;
  fuelEvents: number;
  /** Runs started / ended by themselves from the recorder (src/lib/trips/auto-run-server.ts). */
  autoStarted: number;
  autoEnded: number;
  errors: string[];
}

export async function pollMdvr(): Promise<PollResult> {
  const out: PollResult = { configured: isCmsv6Configured(), buses: 0, positions: 0, alarms: 0, headcounts: 0, seatChecks: 0, fuelReadings: 0, fuelEvents: 0, autoStarted: 0, autoEnded: 0, errors: [] };
  if (!out.configured) return out;

  const { data: links, error } = await db
    .from("mdvr_device_config")
    .select("bus_id, device_id_no, channel_names, channel_health, channel_health_at, buses(bus_number)");
  if (error) {
    out.errors.push(`config: ${error.message}`);
    return out;
  }
  const byDevice = new Map<string, LinkedRecorder>();
  for (const l of links || [])
    if (l.device_id_no)
      byDevice.set(String(l.device_id_no), {
        busId: Number(l.bus_id),
        busNumber: l.buses?.bus_number ?? null,
        channelNames: Array.isArray(l.channel_names) ? l.channel_names : [],
        health: Array.isArray(l.channel_health) ? l.channel_health : null,
        healthAt: l.channel_health_at ?? null,
      });
  out.buses = byDevice.size;
  if (byDevice.size === 0) return out;

  let statuses: Awaited<ReturnType<typeof getStatuses>> = [];
  try {
    statuses = await getStatuses(Array.from(byDevice.keys()));
  } catch (e) {
    out.errors.push(`status: ${(e as Error).message}`);
    return out;
  }

  // Runs start / end by themselves from the recorder (engine on = online) before the head count and seat
  // check below look for a run in progress.
  try {
    const seen = new Set(statuses.map((st) => st.deviceId));
    const signals = [
      ...statuses.filter((st) => byDevice.has(st.deviceId)).map((st) => ({ busId: byDevice.get(st.deviceId)!.busId, online: Boolean(st.online) })),
      // A recorder Lagaam did not report at all is offline.
      ...Array.from(byDevice.entries()).filter(([d]) => !seen.has(d)).map(([, b]) => ({ busId: b.busId, online: false })),
    ];
    const r = await autoRunTick(signals);
    out.autoStarted = r.started;
    out.autoEnded = r.ended;
    out.errors.push(...r.errors);
  } catch (e) {
    out.errors.push(`auto-run: ${(e as Error).message}`);
  }
  const now = new Date().toISOString();
  // Head counts run in parallel after the loop (each takes a Lagaam picture + a face-service call).
  const counting: Promise<void>[] = [];
  for (const s of statuses) {
    const bus = byDevice.get(s.deviceId);
    if (!bus) continue;
    await db
      .from("mdvr_device_config")
      .update({
        online: s.online,
        last_heartbeat: s.online ? now : undefined,
        gps_satellites: s.satellites,
        network: s.network,
        ...(s.online && s.latitude != null ? { last_latitude: s.latitude, last_longitude: s.longitude, last_speed_kmh: s.speedKmh, last_gps_at: now } : {}),
        updated_at: now,
      })
      .eq("bus_id", bus.busId);
    if (s.online && s.latitude != null && s.longitude != null) {
      await recordBusLocation({
        busId: bus.busId,
        busNumber: bus.busNumber ?? undefined,
        latitude: s.latitude,
        longitude: s.longitude,
        speedKmh: s.speedKmh,
        headingDeg: s.headingDeg,
        accuracy: s.satellites && s.satellites >= 6 ? 10 : 30,
        timestamp: now,
        source: "mdvr_cmsv6",
        kind: "recorder",
      }).catch((e) => out.errors.push(`location ${bus.busId}: ${(e as Error).message}`));
      out.positions++;
    }
    if (s.online && healthIsDue(bus.healthAt)) {
      try {
        out.alarms += (await refreshChannelHealth(s.deviceId, bus)) ?? 0;
      } catch (e) {
        out.errors.push(`health ${bus.busId}: ${(e as Error).message}`);
      }
    }
    if (s.online) {
      counting.push(
        runHeadcount({ busId: bus.busId, busNumber: bus.busNumber }, { online: s.online, speedKmh: s.speedKmh })
          .then((r) => {
            if (r.ran) out.headcounts++;
          })
          .catch((e) => {
            out.errors.push(`headcount ${bus.busId}: ${(e as Error).message}`);
          }),
        runEmptyBusCheck({ busId: bus.busId, busNumber: bus.busNumber }, { online: s.online, speedKmh: s.speedKmh })
          .then((r) => {
            if (r.ran) out.headcounts++;
          })
          .catch((e) => {
            out.errors.push(`emptycheck ${bus.busId}: ${(e as Error).message}`);
          }),
        runSeatCheck({ busId: bus.busId, busNumber: bus.busNumber }, { online: s.online, speedKmh: s.speedKmh })
          .then((r) => {
            if (r.ran) out.seatChecks++;
          })
          .catch((e) => {
            out.errors.push(`seatcheck ${bus.busId}: ${(e as Error).message}`);
          }),
        runPassiveFaceScan(
          { busId: bus.busId, busNumber: bus.busNumber },
          { online: s.online, speedKmh: s.speedKmh, latitude: s.latitude, longitude: s.longitude }
        )
          .then(() => undefined)
          .catch((e) => {
            out.errors.push(`passivescan ${bus.busId}: ${(e as Error).message}`);
          })
      );
      let fresh: FreshAlarm[] = [];
      try {
        fresh = await recordAlarms(s.deviceId, bus);
        out.alarms += fresh.length;
      } catch (e) {
        out.errors.push(`alarms ${bus.busId}: ${(e as Error).message}`);
      }
      try {
        const f = await recordFuel(bus, s, fresh);
        if (f.stored) out.fuelReadings++;
        out.fuelEvents += f.events;
      } catch (e) {
        out.errors.push(`fuel ${bus.busId}: ${(e as Error).message}`);
      }
    }
  }
  await Promise.all(counting);
  return out;
}

interface LinkedRecorder {
  busId: number;
  busNumber: number | null;
  channelNames: string[];
  health: ChannelHealth[] | null;
  healthAt: string | null;
}
/** getLoadDeviceInfo talks to the recorder over its 4G link, so ask at most every 5 minutes. */
const HEALTH_EVERY_MS = 5 * 60_000;
const healthIsDue = (at: string | null) => !at || Date.now() - new Date(at).getTime() >= HEALTH_EVERY_MS - 15_000;


/** Number of cameras that just lost signal, or null when the recorder sent no camera report. */
async function refreshChannelHealth(deviceId: string, bus: LinkedRecorder): Promise<number | null> {
  const info = await getDeviceInfo(deviceId);
  if (!info) return null;
  const health: ChannelHealth[] = info.signal.map((signal, i) => ({ signal, recording: info.recording[i] ?? false }));
  const at = new Date().toISOString();
  await db
    .from("mdvr_device_config")
    .update({
      channel_health: health,
      channel_health_at: at,
      ...(info.diskTotalGb != null ? { sd_total_gb: info.diskTotalGb, sd_used_gb: Math.max(0, info.diskTotalGb - (info.diskFreeGb ?? 0)) } : {}),
      ...(info.firmware ? { firmware_app: info.firmware } : {}),
    })
    .eq("bus_id", bus.busId);
  const lost = newlyLostChannels(bus.health, health);
  if (lost.length === 0) return 0;
  const label = bus.busNumber != null ? `Bus ${bus.busNumber}` : "A bus";
  const names = lost.map((i) => `CH${i + 1}${bus.channelNames[i] ? ` (${bus.channelNames[i]})` : ""}`).join(", ");
  await notifyManagers(`${label}: camera signal lost`, `${names} stopped sending video. Check the camera cable and power.`, bus.busId, `camera-lost-${bus.busId}`);
  return lost.length;
}

async function managerIds(): Promise<string[]> {
  const { data: managers } = await supabaseAdmin.from("users").select("id").in("role", ["admin", "transport_admin", "transport_manager"]);
  return (managers || []).map((m) => m.id);
}

/** In-app + push to managers; a tap opens the bus page. `tag` replaces an older push for the same thing. */
async function notifyManagers(title: string, message: string, busId: number, tag: string, ids?: string[]) {
  await notifyUsers(ids ?? (await managerIds()), {
    title,
    message,
    url: `/transport-manager/buses/${busId}`,
    type: "MDVR_ALARM",
    push: { tag, data: { kind: "MDVR_ALARM" } },
  });
}

/** Stores the recorder's current alarms and notifies managers; returns the alarms that were new in this poll. */
async function recordAlarms(deviceId: string, bus: { busId: number; busNumber: number | null }): Promise<FreshAlarm[]> {
  const alarms = await getAlarms(deviceId);
  if (alarms.length === 0) return [];
  const { data: inserted } = await db
    .from("mdvr_alarms")
    .upsert(
      alarms.map((a) => ({
        guid: a.guid,
        bus_id: bus.busId,
        device_id: deviceId,
        alarm_type: a.type,
        // The readable name (Lagaam's own desc is often just "Recorder alarm").
        description: alarmName(a.type),
        alarm_at: a.time ? new Date(a.time.replace(" ", "T") + "+05:30").toISOString() : null,
        latitude: a.latitude,
        longitude: a.longitude,
      })),
      { onConflict: "guid", ignoreDuplicates: true }
    )
    .select("guid, alarm_type, alarm_at, latitude, longitude");
  const fresh: FreshAlarm[] = ((inserted || []) as any[]).map((r) => ({
    guid: String(r.guid),
    type: Number(r.alarm_type) || 0,
    alarmAt: r.alarm_at ?? null,
    latitude: r.latitude ?? null,
    longitude: r.longitude ?? null,
  }));
  if (fresh.length === 0) return [];
  const planned = planAlarmNotifications(fresh);
  if (planned.length === 0) return fresh;
  let managers: string[] | null = null;
  let stops: { name: string | null; latitude: number | null; longitude: number | null }[] | null = null;
  for (const a of planned) {
    if (a.kind === "normal" && !(await claimAlarmHour(bus.busId, a.type, fresh.filter((f) => f.type === a.type).length))) continue;
    managers ??= await managerIds();
    if (managers.length === 0) break;
    stops ??= await loadStops();
    const countLastHour = a.kind === "normal" ? await alarmsInLastHour(bus.busId, a.type) : 0;
    await notifyUsers(managers, {
      title: alarmTitle(a.name, bus.busNumber),
      message: alarmMessage({ name: a.name, busNumber: bus.busNumber, alarmAt: a.alarmAt, place: nearestPlace(a.latitude, a.longitude, stops), countLastHour }),
      url: `/transport-manager/buses/${bus.busId}`,
      type: "MDVR_ALARM",
      push:
        a.kind === "critical"
          ? { tag: `mdvr-critical-${bus.busId}-${a.type}`, requireInteraction: true, data: { kind: "MDVR_ALARM", severity: "critical" } }
          : { tag: `mdvr-alarm-${bus.busId}-${a.type}`, data: { kind: "MDVR_ALARM", severity: "normal" } },
    });
  }
  return fresh;
}

/**
 * True when this bus + alarm type has not been notified in the last hour (and marks it as notified).
 * Redis key alarmDedupeKey() with SET NX EX 3600. Without Redis (or on a Redis error): notify only if no
 * earlier alarm of the type was stored for the bus in the last hour.
 */
async function claimAlarmHour(busId: number, type: number, freshOfType: number): Promise<boolean> {
  if (redis) {
    try {
      const r = await redis.set(alarmDedupeKey(busId, type), Date.now(), { nx: true, ex: ALARM_DEDUPE_SECONDS });
      return r === "OK";
    } catch (e) {
      console.warn("[mdvr] alarm dedupe key failed:", (e as Error)?.message);
    }
  }
  return (await alarmsInLastHour(busId, type)) <= freshOfType;
}

async function alarmsInLastHour(busId: number, type: number): Promise<number> {
  const since = new Date(Date.now() - ALARM_DEDUPE_SECONDS * 1000).toISOString();
  const { count } = await db
    .from("mdvr_alarms")
    .select("guid", { count: "exact", head: true })
    .eq("bus_id", busId)
    .eq("alarm_type", type)
    .gte("created_at", since);
  return count ?? 0;
}

async function loadStops(): Promise<{ name: string | null; latitude: number | null; longitude: number | null }[]> {
  const { data } = await supabaseAdmin.from("stops").select("name, latitude, longitude");
  return (data || []) as { name: string | null; latitude: number | null; longitude: number | null }[];
}

export interface DiscoveredDevice {
  deviceId: string;
  plate: string;
  channels: string[];
  linkedBusId: number | null;
  suggestedBusId: number | null;
  suggestedBusNumber: number | null;
}

/** Recorders visible in Lagaam, with the CampusFleet bus they are linked to or a suggestion from the plate name. */
export async function discoverDevices(): Promise<DiscoveredDevice[]> {
  const [vehicles, { data: links }, { data: buses }] = await Promise.all([
    listVehicles(),
    db.from("mdvr_device_config").select("bus_id, device_id_no"),
    supabaseAdmin.from("buses").select("id, bus_number"),
  ]);
  const linked = new Map<string, number>(((links || []) as any[]).map((l) => [String(l.device_id_no), Number(l.bus_id)]));
  // Keep stored channel names in step with Lagaam (names can be renamed there).
  await Promise.all(
    vehicles
      .filter((v) => linked.has(v.deviceId))
      .map((v) => db.from("mdvr_device_config").update({ channel_names: v.channels, cmsv6_plate: v.plate || null }).eq("device_id_no", v.deviceId))
  );
  return vehicles.map((v) => {
    const n = busNumberFromPlate(v.plate);
    const bus = n != null ? (buses || []).find((b) => b.bus_number === n) : undefined;
    return {
      deviceId: v.deviceId,
      plate: v.plate,
      channels: v.channels,
      linkedBusId: linked.get(v.deviceId) ?? null,
      suggestedBusId: bus?.id ?? null,
      suggestedBusNumber: bus?.bus_number ?? null,
    };
  });
}

/** Link a Lagaam recorder to a bus (one recorder per bus; re-linking moves it). */
export async function linkDevice(deviceId: string, busId: number, actor: AuditActor) {
  // Plate and channel names come from Lagaam, not from the request; this also checks the recorder is on the account.
  const vehicle = (await listVehicles()).find((v) => v.deviceId === deviceId);
  if (!vehicle) throw new Error("This recorder is not on the Lagaam account.");
  const plate = vehicle.plate || null;
  await db.from("mdvr_device_config").delete().eq("device_id_no", deviceId).neq("bus_id", busId);
  const { error } = await db
    .from("mdvr_device_config")
    .upsert({ bus_id: busId, device_id_no: deviceId, cmsv6_plate: plate, channel_names: vehicle.channels, server1_host: process.env.CMSV6_BASE_URL ? new URL(process.env.CMSV6_BASE_URL).hostname : null, updated_at: new Date().toISOString() }, { onConflict: "bus_id" });
  if (error) throw new Error(error.message);
  await writeAudit(actor, { action: "MDVR_LINKED", entity: "Bus", entityId: busId, newValue: { device_id: deviceId, plate } });
}

/**
 * "Check cameras now" from the live view: ask the recorder for status + camera health right away
 * instead of waiting for the 5-minute poll. Returns whether the recorder is online.
 */
export async function checkRecorderNow(busId: number): Promise<{ online: boolean; checked: boolean }> {
  const { data: cfg } = await db
    .from("mdvr_device_config")
    .select("bus_id, device_id_no, channel_names, channel_health, channel_health_at, buses(bus_number)")
    .eq("bus_id", busId)
    .maybeSingle();
  if (!cfg?.device_id_no) throw new Error("This bus has no linked recorder.");
  const deviceId = String(cfg.device_id_no);
  const [s] = await getStatuses([deviceId]);
  const online = Boolean(s?.online);
  const now = new Date().toISOString();
  await db
    .from("mdvr_device_config")
    .update({ online, ...(online ? { last_heartbeat: now } : {}), updated_at: now })
    .eq("bus_id", busId);
  if (!online) return { online, checked: false };
  const lost = await refreshChannelHealth(deviceId, {
    busId,
    busNumber: cfg.buses?.bus_number ?? null,
    channelNames: Array.isArray(cfg.channel_names) ? cfg.channel_names : [],
    health: Array.isArray(cfg.channel_health) ? cfg.channel_health : null,
    healthAt: cfg.channel_health_at ?? null,
  });
  return { online, checked: lost !== null };
}
export { resolveRecorderChannel, type RecorderChannel } from "./recorder-channel";

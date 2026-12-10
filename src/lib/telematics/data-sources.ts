import { supabaseAdmin } from "@/lib/supabaseClient";
import { lastSeenByKind } from "./sources";
import { LOCATION_SOURCE_SETTINGS, type LocationKind, type LocationSourceSetting } from "./source-kinds";
/**
 * Bus Data Sources (Transport admin): every bus with the devices that feed it.
 * - Location: setting + which kinds reported in the last 90 s (Redis).
 * - Cameras: linked Lagaam video recorder (mdvr_device_config).
 * - GPS unit / RFID reader: ESP32 ids on the bus (buses.gps_device_id / rfid_device_id).
 * - Door cameras: active gate_devices paired to the bus.
 */
export interface BusDataSourceRow {
  busId: number;
  busNumber: string | number;
  registrationNo: string | null;
  locationSource: LocationSourceSetting;
  lastSeen: Record<LocationKind, string | null>;
  recorder: { deviceId: string; online: boolean | null; lastHeartbeat: string | null; channels: number } | null;
  gpsDeviceId: string | null;
  rfidDeviceId: string | null;
  doorCameras: number;
}
const db = supabaseAdmin as any; // buses.location_source from migration 20261211
export async function listBusDataSources(): Promise<{ rows: BusDataSourceRow[]; settingSaved: boolean }> {
  let buses = await db.from("buses").select("id, bus_number, registration_no, gps_device_id, rfid_device_id, location_source").order("bus_number", { ascending: true });
  const settingSaved = !buses.error;
  if (buses.error) buses = await db.from("buses").select("id, bus_number, registration_no, gps_device_id, rfid_device_id").order("bus_number", { ascending: true });
  if (buses.error) throw new Error(buses.error.message);
  const [rec, gates] = await Promise.all([
    db.from("mdvr_device_config").select("bus_id, device_id_no, online, last_heartbeat, channel_names"),
    db.from("gate_devices").select("bus_id").is("revoked_at", null),
  ]);
  const recByBus = new Map<number, any>((rec.data || []).filter((r: any) => r.device_id_no).map((r: any) => [Number(r.bus_id), r]));
  const doors = new Map<number, number>();
  for (const g of gates.data || []) if (g.bus_id != null) doors.set(Number(g.bus_id), (doors.get(Number(g.bus_id)) ?? 0) + 1);
  const rows = await Promise.all(
    (buses.data || []).map(async (b: any): Promise<BusDataSourceRow> => {
      const r = recByBus.get(Number(b.id));
      return {
        busId: Number(b.id),
        busNumber: b.bus_number,
        registrationNo: b.registration_no ?? null,
        locationSource: LOCATION_SOURCE_SETTINGS.includes(b.location_source) ? b.location_source : "auto",
        lastSeen: await lastSeenByKind(b.id),
        recorder: r
          ? { deviceId: String(r.device_id_no), online: typeof r.online === "boolean" ? r.online : null, lastHeartbeat: r.last_heartbeat ?? null, channels: Array.isArray(r.channel_names) ? r.channel_names.length : 0 }
          : null,
        gpsDeviceId: b.gps_device_id || null,
        rfidDeviceId: b.rfid_device_id || null,
        doorCameras: doors.get(Number(b.id)) ?? 0,
      };
    })
  );
  return { rows, settingSaved };
}
export async function saveLocationSource(busId: number, setting: LocationSourceSetting): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data, error } = await db.from("buses").update({ location_source: setting }).eq("id", busId).select("id").maybeSingle();
  if (error) return { ok: false, status: 500, error: error.code === "42703" ? "Apply migration 20261211_bus_location_source.sql first." : "Could not save." };
  if (!data) return { ok: false, status: 404, error: "Bus not found." };
  return { ok: true };
}

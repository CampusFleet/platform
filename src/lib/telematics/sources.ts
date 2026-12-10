import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheGet, cacheSet, cacheDel } from "@/lib/redis";
/**
 * Bus Data Sources: which device a bus's live position comes from.
 *
 * Three kinds of device can report a bus's GPS: the Lagaam video recorder (polled every minute), a GPS
 * unit / ESP32 (device key or signed device) and the driver's phone (driver console). Before this, every
 * report overwrote the last one, so a bus could jump between two positions. Now each bus has a setting
 * (`buses.location_source`, migration 20261211):
 * - "auto": the best source that reported in the last 90 s wins (recorder, then GPS unit, then phone);
 * - "recorder" / "gps_device" / "phone": only that source, but if it has been silent for 90 s the next
 *   one in the auto order is used so the bus never disappears from the map.
 * The kind is decided on the server from how the report was authenticated, never from the request body.
 */
import { chooseSource, LOCATION_KINDS, LOCATION_SOURCE_SETTINGS, SOURCE_FRESH_S, type LocationKind, type LocationSourceSetting } from "./source-kinds";
export * from "./source-kinds";
/** Bus database id as a string ("53", "bus-53" → "53"). */
const idOf = (busId: string | number) => String(busId).replace(/[^0-9]/g, "") || String(busId);
const seenKey = (busId: string | number, kind: LocationKind) => `telematics:src:${idOf(busId)}:${kind}`;
const settingKey = (busId: string | number) => `telematics:src-setting:${idOf(busId)}`;
export async function getLocationSourceSetting(busId: string | number): Promise<LocationSourceSetting> {
  const cached = await cacheGet<LocationSourceSetting>(settingKey(busId));
  if (cached && LOCATION_SOURCE_SETTINGS.includes(cached)) return cached;
  const id = Number(String(busId).replace(/[^0-9]/g, ""));
  let setting: LocationSourceSetting = "auto";
  if (Number.isInteger(id) && id > 0) {
    // Column from migration 20261211 (cast until database.types is regenerated). Missing column → auto.
    const { data, error } = await (supabaseAdmin as any).from("buses").select("location_source").eq("id", id).maybeSingle();
    if (!error && LOCATION_SOURCE_SETTINGS.includes(data?.location_source)) setting = data.location_source;
  }
  await cacheSet(settingKey(busId), setting, 300, false);
  return setting;
}
export async function forgetLocationSourceSetting(busId: number) {
  await cacheDel(settingKey(busId));
}
/** Last time each kind reported for a bus (ISO), or null. */
export async function lastSeenByKind(busId: string | number): Promise<Record<LocationKind, string | null>> {
  const entries = await Promise.all(LOCATION_KINDS.map(async (k) => [k, (await cacheGet<string>(seenKey(busId, k))) ?? null] as const));
  return Object.fromEntries(entries) as Record<LocationKind, string | null>;
}
/**
 * Record that `kind` reported for this bus and decide whether its position should be used.
 * Without Redis every report is used (same as before).
 */
export async function acceptLocation(busId: string | number, kind: LocationKind): Promise<boolean> {
  const now = new Date().toISOString();
  await cacheSet(seenKey(busId, kind), now, SOURCE_FRESH_S, false);
  const seen = await lastSeenByKind(busId);
  const fresh = new Set(LOCATION_KINDS.filter((k) => seen[k] != null));
  fresh.add(kind);
  const setting = await getLocationSourceSetting(busId);
  const winner = chooseSource(setting, fresh);
  return winner === null || winner === kind;
}

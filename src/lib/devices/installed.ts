import { db } from "@/lib/supabaseClient";
import { cacheDel, getOrFetchWithCache } from "@/lib/redis";
export { hasActiveDisplay } from "@/lib/bus-display/verify";

/**
 * Which buses have a device installed (docs/DEVICE_SETUP_SPLIT.md "Installed, on and live"). Server-only.
 *   - Installed reader: gate_devices row, kind ESP32_RFID, revoked_at null.
 *   - Installed display: bus_displays row, status ACTIVE.
 * Fails closed: a read error means "not installed" (empty set / false). Cached 30 s in Redis
 * (`devices:installed:<kind>:campus:<id>`, `devices:installed:reader:bus:<id>`).
 */

const TTL_S = 30;

async function campusBusIds(campusId: string): Promise<number[]> {
  const { data, error } = await db.from("buses").select("id").eq("campus_id", campusId);
  if (error) throw new Error(error.message);
  return (data || []).map((b) => Number(b.id));
}

async function cachedIds(key: string, load: () => Promise<number[]>): Promise<Set<number>> {
  try {
    const ids = await getOrFetchWithCache<number[]>({ key, ttl: TTL_S, allowEmpty: true, staleIfError: false, fetchFn: load });
    return new Set((ids || []).map(Number).filter(Number.isFinite));
  } catch {
    return new Set();
  }
}

/** Bus ids of a campus with an installed RFID reader. */
export async function installedReaderBusIds(campusId: string): Promise<Set<number>> {
  if (!campusId) return new Set();
  return cachedIds(`devices:installed:reader:campus:${campusId}`, async () => {
    const buses = await campusBusIds(campusId);
    if (!buses.length) return [];
    const { data, error } = await db.from("gate_devices").select("bus_id").eq("kind", "ESP32_RFID").is("revoked_at", null).in("bus_id", buses);
    if (error) throw new Error(error.message);
    return Array.from(new Set((data || []).map((r) => Number(r.bus_id)).filter(Number.isFinite)));
  });
}

/** Bus ids of a campus with an installed (ACTIVE) door display. */
export async function installedDisplayBusIds(campusId: string): Promise<Set<number>> {
  if (!campusId) return new Set();
  return cachedIds(`devices:installed:display:campus:${campusId}`, async () => {
    const buses = await campusBusIds(campusId);
    if (!buses.length) return [];
    const { data, error } = await db.from("bus_displays").select("bus_id").eq("status", "ACTIVE").in("bus_id", buses);
    if (error) throw new Error(error.message);
    return Array.from(new Set((data || []).map((r) => Number(r.bus_id)).filter(Number.isFinite)));
  });
}

/** Does this bus have an installed RFID reader? */
export async function hasActiveReader(busId: number | string): Promise<boolean> {
  if (!/^\d{1,12}$/.test(String(busId))) return false;
  const ids = await cachedIds(`devices:installed:reader:bus:${Number(busId)}`, async () => {
    const { data, error } = await db.from("gate_devices").select("bus_id").eq("kind", "ESP32_RFID").is("revoked_at", null).eq("bus_id", Number(busId)).limit(1);
    if (error) throw new Error(error.message);
    return (data || []).length ? [Number(busId)] : [];
  });
  return ids.has(Number(busId));
}

/** Clear the cached answers for these buses (and their campuses) after a device is installed, moved or removed. */
export async function forgetInstalled(...busIds: Array<number | string | null | undefined>): Promise<void> {
  const ids = busIds.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (!ids.length) return;
  try {
    const { data } = await db.from("buses").select("id, campus_id").in("id", ids);
    const campuses = new Set((data || []).map((b) => b.campus_id).filter((c): c is string => Boolean(c)));
    await Promise.all([
      ...ids.map((id) => cacheDel(`devices:installed:reader:bus:${id}`)),
      ...Array.from(campuses).flatMap((c) => [cacheDel(`devices:installed:reader:campus:${c}`), cacheDel(`devices:installed:display:campus:${c}`)]),
    ]);
  } catch {
    // The cache runs out after 30 s anyway.
  }
}

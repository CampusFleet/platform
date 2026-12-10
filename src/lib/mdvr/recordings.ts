import { cacheGet, cacheSet } from "@/lib/redis";
import { listRecordings, type Cmsv6Recording } from "./cmsv6";
/**
 * A day's recordings of one recorder, cached 10 min in Redis (`mdvr:recordings:<device>:<date>`), so
 * pressing play does not ask the bus again. The cached links carry no Lagaam session.
 */
const TTL_S = 10 * 60;
export async function dayRecordings(deviceId: string, date: string, { fresh = false } = {}): Promise<Cmsv6Recording[]> {
  const key = `mdvr:recordings:${deviceId}:${date}`;
  if (!fresh) {
    const hit = await cacheGet<Cmsv6Recording[]>(key);
    if (hit) return hit;
  }
  const list = await listRecordings(deviceId, date, -1);
  await cacheSet(key, list, TTL_S, false);
  return list;
}

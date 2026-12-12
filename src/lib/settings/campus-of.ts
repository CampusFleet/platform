import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheGet, cacheSet } from "@/lib/redis";

/**
 * Which campus a bus, student or person belongs to (server-only), for per-campus transit settings.
 * Cached 5 min in Redis (`campus-of:<kind>:<id>`); "" is cached for "no campus" so misses are cheap.
 */
const db = supabaseAdmin as any;

async function cached(key: string, load: () => Promise<string | null>): Promise<string | null> {
  const hit = await cacheGet<string>(key).catch(() => null);
  if (hit !== null && hit !== undefined) return hit || null;
  const v = await load().catch(() => null);
  await cacheSet(key, v || "", 300).catch(() => {});
  return v;
}

export const campusOfBus = (busId: number | string | null | undefined) =>
  busId == null || busId === "" || !Number.isFinite(Number(busId))
    ? Promise.resolve(null)
    : cached(`campus-of:bus:${Number(busId)}`, async () => (await db.from("buses").select("campus_id").eq("id", Number(busId)).maybeSingle()).data?.campus_id ?? null);

export const campusOfStudent = (studentId: string | null | undefined) =>
  !studentId
    ? Promise.resolve(null)
    : cached(`campus-of:student:${studentId}`, async () => (await db.from("students").select("campus_id").eq("id", studentId).maybeSingle()).data?.campus_id ?? null);

/** A signed-in person: their student row's campus, else users.campus_id. */
export const campusOfUser = (userId: string | null | undefined) =>
  !userId
    ? Promise.resolve(null)
    : cached(`campus-of:user:${userId}`, async () => {
        const { data: st } = await db.from("students").select("campus_id").eq("user_id", userId).maybeSingle();
        if (st?.campus_id) return st.campus_id;
        return (await db.from("users").select("campus_id").eq("id", userId).maybeSingle()).data?.campus_id ?? null;
      });

export interface CampusHint {
  campusId?: string | null;
  busId?: number | string | null;
  studentId?: string | null;
  userId?: string | null;
}

/** First campus found from the hint: explicit campus, then bus, student, person. */
export async function resolveCampus(h: CampusHint | undefined): Promise<string | null> {
  if (!h) return null;
  if (h.campusId) return h.campusId;
  return (await campusOfBus(h.busId)) || (await campusOfStudent(h.studentId)) || (await campusOfUser(h.userId));
}

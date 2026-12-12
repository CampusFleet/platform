import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheDel, cacheGet, cacheSet } from "@/lib/redis";
import { ALL_CAMPUS_ROLES, scopeAllows, type CampusScope } from "./campus-rules";

/**
 * Which campuses a signed-in person works on (server-only). Owner and developer: all campuses.
 * Everyone else: their rows in user_campuses (migration 20261216), cached 60 s in Redis
 * (`campus-scope:<userId>`, cleared by setUserCampuses). Before the migration is applied the table is
 * missing and everyone keeps seeing all campuses, as before.
 */
export type { CampusScope };
export { scopeAllows, scopeAllowsAny } from "./campus-rules";

const KEY = (userId: string) => `campus-scope:${userId}`;
const db = supabaseAdmin as any; // user_campuses is not in database.types until regenerated

export async function getCampusScope(session: { userId: string; role: string }): Promise<CampusScope> {
  if ((ALL_CAMPUS_ROLES as readonly string[]).includes(session.role)) return { all: true };
  const cached = await cacheGet<CampusScope>(KEY(session.userId)).catch(() => null);
  if (cached) return cached;
  const { data, error } = await db.from("user_campuses").select("campus_id").eq("user_id", session.userId);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205") return { all: true }; // migration not applied yet
    console.warn("[campus-scope] lookup failed:", error.code || error.message);
    return { all: false, campusIds: [] }; // fail closed
  }
  const scope: CampusScope = { all: false, campusIds: ((data || []) as { campus_id: string }[]).map((r) => r.campus_id).sort() };
  await cacheSet(KEY(session.userId), scope, 60).catch(() => {});
  return scope;
}

export class CampusAccessError extends Error {
  status = 403;
  constructor() {
    super("This belongs to a campus you do not work on.");
  }
}

/** Throws CampusAccessError (403) when the campus is outside the person's scope. */
export async function assertCampusAccess(session: { userId: string; role: string }, campusId: string | null | undefined): Promise<void> {
  if (!scopeAllows(await getCampusScope(session), campusId)) throw new CampusAccessError();
}

/** Sets a person's campuses through rpc set_user_campuses (rules and audit in Postgres). */
export async function setUserCampuses(actorId: string, targetId: string, campusIds: string[]) {
  const { data, error } = await db.rpc("set_user_campuses", { p_actor: actorId, p_target: targetId, p_campus_ids: campusIds });
  if (error) {
    if (error.code === "PGRST202") return { ok: false as const, status: 503, error: "This needs the 20261216 database update. Ask the owner to run it." };
    console.error("[campus-scope] set failed:", error.code || error.message);
    return { ok: false as const, status: 500, error: "Could not save the campuses." };
  }
  if (!data?.ok) return { ok: false as const, status: 409, error: String(data?.error || "Could not save the campuses.") };
  await cacheDel(KEY(targetId)).catch(() => {});
  return { ok: true as const, campusIds: (data.campusIds || []) as string[] };
}

/** Campuses of many users at once (for people lists). Empty map before the migration. */
export async function campusesByUser(userIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!userIds.length) return out;
  const { data } = await db.from("user_campuses").select("user_id, campus_id").in("user_id", userIds);
  for (const r of (data || []) as { user_id: string; campus_id: string }[]) out.set(r.user_id, [...(out.get(r.user_id) || []), r.campus_id]);
  return out;
}

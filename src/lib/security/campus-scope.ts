import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheDel, cacheGet, cacheSet } from "@/lib/redis";
import { ALL_CAMPUS_ROLES, scopeAllows, type CampusScope } from "./campus-rules";
import { isSafeId } from "./safe-id";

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

/** Buses and routes of the caller's campuses, for filtering fleet screens and checking writes. */
export interface CampusFleet {
  all: boolean;
  busOk: (busId: number | null | undefined) => boolean;
  routeOk: (routeId: string | null | undefined) => boolean;
}

export async function getCampusFleet(session: { userId: string; role: string }): Promise<CampusFleet> {
  const scope = await getCampusScope(session);
  if (scope.all) return { all: true, busOk: () => true, routeOk: () => true };
  const ids = scope.campusIds.filter(isSafeId); // interpolated into a PostgREST .or() filter
  if (ids.length === 0) return { all: false, busOk: () => false, routeOk: () => false };
  const list = ids.join(",");
  const [buses, routes] = await Promise.all([
    db.from("buses").select("id").in("campus_id", ids),
    db.from("routes").select("id").or(`campus_id.in.(${list}),origin_campus_id.in.(${list}),destination_campus_id.in.(${list})`),
  ]);
  // Before migration 20261217 buses have no campus_id: keep every bus (routes still scope the runs).
  const busSet = buses.error ? null : new Set<number>(((buses.data || []) as { id: number }[]).map((b) => b.id));
  const routeSet = new Set<string>(((routes.data || []) as { id: string }[]).map((r) => r.id));
  return {
    all: false,
    busOk: (id) => id != null && (busSet ? busSet.has(id) : true),
    routeOk: (id) => Boolean(id) && routeSet.has(id as string),
  };
}

/**
 * For per-bus API routes: a 404 response when the bus is on a campus the caller does not work on, else null.
 * (404, not 403, so other campuses' bus ids are not confirmed.)
 */
export async function busOutsideScope(session: { userId: string; role: string } | null, busId: number): Promise<Response | null> {
  if (!session) return null; // the route's own session check answers
  const f = await getCampusFleet(session);
  if (f.busOk(busId)) return null;
  return Response.json({ success: false, error: "Bus not found." }, { status: 404 });
}

/**
 * Student ids the caller may see (students.campus_id in scope, or no campus yet). null = every student.
 * Used to filter staff lists of fees, access and similar.
 */
export async function studentIdsInScope(session: { userId: string; role: string }): Promise<Set<string> | null> {
  const scope = await getCampusScope(session);
  if (scope.all) return null;
  const ids = scope.campusIds.filter(isSafeId);
  const q = db.from("students").select("id");
  const { data } = ids.length ? await q.or(`campus_id.is.null,campus_id.in.(${ids.join(",")})`) : await q.is("campus_id", null);
  return new Set(((data || []) as { id: string }[]).map((r) => r.id));
}

/** 404 response when the student is on a campus the caller does not work on, else null. */
export async function studentOutsideScope(session: { userId: string; role: string } | null, studentId: string): Promise<Response | null> {
  if (!session) return null;
  const allowed = await studentIdsInScope(session);
  if (!allowed || allowed.has(studentId)) return null;
  return Response.json({ success: false, error: "Student not found." }, { status: 404 });
}

/** 404 response when the security incident's bus is on another campus, else null. */
export async function incidentOutsideScope(session: { userId: string; role: string } | null, incidentId: string): Promise<Response | null> {
  if (!session) return null;
  const { data } = await db.from("bus_security_incidents").select("bus_id").eq("id", incidentId).maybeSingle();
  return data?.bus_id != null ? busOutsideScope(session, Number(data.bus_id)) : null;
}

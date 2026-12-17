import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheDel, cacheGet, cacheSet, invalidateCachedUserRole, setCachedUserRole } from "@/lib/redis";
import { isAllCampusRole, routeInCampusScope, scopeAllows, type CampusScope } from "./campus-rules";
import { isSafeId } from "./safe-id";

/**
 * Which campus a signed-in person works on (server-only).
 * - super_admin and developer: all campuses ({ all: true }).
 * - everyone else: their single users.campus_id column (migration 20270111_single_campus_per_user.sql),
 *   cached 60 s in Redis (`campus-scope:<userId>`).
 * Always fails closed ({ all: false, campusIds: [] }) on lookup errors or missing campus_id.
 */
export type { CampusScope };
export { isAllCampusRole, scopeAllows, scopeAllowsAny } from "./campus-rules";

const KEY = (userId: string) => `campus-scope:${userId}`;
const CAMPUS_OF_USER_KEY = (userId: string) => `campus-of:user:${userId}`;
const CHAT_CHANNELS_KEY = (userId: string) => `chat:user:channels:v2:${userId}`;
const ENGINEER_CAMPUS_KEY = (campusId: string) => `engineer-present:campus:${campusId}`;
const db = supabaseAdmin as any;

export async function invalidateUserCampusCaches(
  userId: string,
  opts: { campusIds?: (string | null | undefined)[]; newRole?: string; invalidateRole?: boolean } = {}
): Promise<void> {
  const keys = [KEY(userId), CAMPUS_OF_USER_KEY(userId), CHAT_CHANNELS_KEY(userId)];
  for (const cid of opts.campusIds || []) {
    if (cid) keys.push(ENGINEER_CAMPUS_KEY(cid));
  }
  const tasks: Promise<unknown>[] = keys.map((k) => cacheDel(k).catch(() => {}));
  if (opts.newRole) tasks.push(setCachedUserRole(userId, opts.newRole).catch(() => {}));
  else if (opts.invalidateRole) tasks.push(invalidateCachedUserRole(userId).catch(() => {}));
  await Promise.all(tasks);
}

export async function getCampusScope(session: { userId: string; role: string }): Promise<CampusScope> {
  if (isAllCampusRole(session.role)) return { all: true };
  const cached = await cacheGet<CampusScope>(KEY(session.userId)).catch(() => null);
  if (cached) return cached;
  const { data, error } = await db.from("users").select("role, campus_id").eq("id", session.userId).maybeSingle();
  if (error || !data) {
    if (error) console.warn("[campus-scope] lookup failed:", error.code || error.message);
    return { all: false, campusIds: [] }; // fail closed
  }
  if (isAllCampusRole(data.role)) return { all: true };
  const scope: CampusScope = { all: false, campusIds: data.campus_id ? [String(data.campus_id)] : [] };
  await cacheSet(KEY(session.userId), scope, 60).catch(() => {});
  return scope;
}

/** Single campus assigned to the actor (null for super_admin/developer or unassigned accounts). */
export async function getActorCampus(userId: string): Promise<{ id: string; name: string } | null> {
  const { data, error } = await db.from("users").select("campus_id").eq("id", userId).maybeSingle();
  if (error || !data?.campus_id) return null;
  const { data: campus } = await db.from("campuses").select("id, name").eq("id", data.campus_id).maybeSingle();
  if (!campus) return null;
  return { id: String(campus.id), name: String(campus.name || campus.id) };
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

export interface RoleCampusChangeResult {
  ok: true;
  userId: string;
  role: string;
  campusId: string | null;
  campusName: string | null;
  oldRole: string;
  oldCampusId: string | null;
}

/** Atomically changes role + single campus via rpc change_user_role_and_campus. */
export async function changeUserRoleAndCampus(
  actorId: string,
  targetId: string,
  newRole: string,
  campusId?: string | null
): Promise<RoleCampusChangeResult | { ok: false; status: number; code?: string; error: string }> {
  const { data, error } = await db.rpc("change_user_role_and_campus", {
    p_actor: actorId,
    p_target: targetId,
    p_new_role: newRole,
    p_campus_id: campusId ?? null,
  });
  if (error) {
    if (error.code === "PGRST202") {
      return { ok: false, status: 503, error: "This needs the 20270111 database update. Ask a super admin to run it." };
    }
    console.error("[campus-scope] change_user_role_and_campus failed:", error.code || error.message);
    return { ok: false, status: 500, error: "Could not change the role." };
  }
  if (!data?.ok) {
    return {
      ok: false,
      status: Number(data?.status) || 409,
      code: data?.code ? String(data.code) : undefined,
      error: String(data?.error || "Could not change the role."),
    };
  }
  const touchesEngineer = data.oldRole === "transport_engineer" || data.role === "transport_engineer";
  await invalidateUserCampusCaches(targetId, {
    newRole: String(data.role),
    campusIds: touchesEngineer ? [data.oldCampusId, data.campusId] : [],
  });
  return {
    ok: true,
    userId: String(data.userId),
    role: String(data.role),
    campusId: data.campusId ? String(data.campusId) : null,
    campusName: data.campusName ? String(data.campusName) : null,
    oldRole: String(data.oldRole || "student"),
    oldCampusId: data.oldCampusId ? String(data.oldCampusId) : null,
  };
}

/** Super-admin-only single-campus assignment / cross-campus transfer via rpc set_user_campus. */
export async function setUserCampus(actorId: string, targetId: string, campusId: string | null) {
  const { data, error } = await db.rpc("set_user_campus", {
    p_actor: actorId,
    p_target: targetId,
    p_campus_id: campusId ?? null,
  });
  if (error) {
    if (error.code === "PGRST202") {
      return { ok: false as const, status: 503, error: "This needs the 20270111 database update. Ask a super admin to run it." };
    }
    console.error("[campus-scope] set_user_campus failed:", error.code || error.message);
    return { ok: false as const, status: 500, error: "Could not save the campus." };
  }
  if (!data?.ok) {
    return {
      ok: false as const,
      status: Number(data?.status) || 409,
      code: data?.code ? String(data.code) : undefined,
      error: String(data?.error || "Could not save the campus."),
    };
  }
  await invalidateUserCampusCaches(targetId, {
    campusIds: data.role === "transport_engineer" ? [data.oldCampusId, data.campusId] : [],
  });
  return {
    ok: true as const,
    userId: String(data.userId),
    role: String(data.role),
    campusId: data.campusId ? String(data.campusId) : null,
    campusName: data.campusName ? String(data.campusName) : null,
  };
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
    db.from("routes").select("id, route_kind, campus_id, origin_campus_id, destination_campus_id").or(`campus_id.in.(${list}),origin_campus_id.in.(${list}),destination_campus_id.in.(${list})`),
  ]);
  const busSet = buses.error ? null : new Set<number>(((buses.data || []) as { id: number }[]).map((b) => b.id));
  const routeSet = new Set<string>(
    ((routes.data || []) as { id: string; route_kind?: string | null; campus_id?: string | null; origin_campus_id?: string | null; destination_campus_id?: string | null }[])
      .filter((r) => routeInCampusScope(scope, r))
      .map((r) => r.id)
  );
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

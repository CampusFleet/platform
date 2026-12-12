import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { ADMIN_ASSIGNABLE_ROLES } from "@/lib/security/campus-rules";
import { campusesByUser, getCampusScope, setUserCampuses } from "@/lib/security/campus-scope";

/**
 * Team pages: who works on which campus (server-only).
 * Owner (/owner/team): administrators; every campus.
 * Admin (/admin/team): transport engineers, transport admins and managers; only the admin's own campuses.
 * Rules are enforced again in rpc set_user_campuses.
 * One role, one portal: a campus without the role that runs it is shown as a gap (nobody else covers it).
 */
export const TEAM_ROLES_FOR_OWNER = ["admin"] as const;
/** The role each viewer must make sure every campus has. */
const GAP_ROLE = { owner: "admin", admin: "transport_admin" } as const;

export interface TeamPerson {
  id: string;
  name: string;
  email: string | null;
  role: string;
  campusIds: string[];
}
export interface TeamBus {
  id: number;
  number: number;
  campusId: string | null;
  hasUpcomingRuns: boolean;
}
export interface TeamData {
  ready: boolean;
  /** Owner only: every bus and its campus (null before migration 20261217). */
  buses: TeamBus[] | null;
  /** Campuses the viewer may give (owner: all). */
  campuses: { id: string; name: string }[];
  people: TeamPerson[];
  /** Campuses (of the viewer) with nobody in the role that runs them: owner → no administrator, admin → no transport admin. */
  gaps: { campusId: string; name: string; role: string }[];
}

export async function getTeam(session: { userId: string; role: string }): Promise<TeamData> {
  const roles = session.role === "owner" ? TEAM_ROLES_FOR_OWNER : ADMIN_ASSIGNABLE_ROLES;
  const scope = await getCampusScope(session);
  const [campusRes, peopleRes, probe] = await Promise.all([
    supabaseAdmin.from("campuses").select("id, name").order("name"),
    supabaseAdmin.from("users").select("id, full_name, email, role").in("role", roles as unknown as string[]).neq("id", session.userId).order("full_name"),
    (supabaseAdmin as any).from("user_campuses").select("user_id").limit(1),
  ]);
  const people = peopleRes.data || [];
  const buses = session.role === "owner" ? await ownerBuses() : null;
  const byUser = await campusesByUser(people.map((p) => p.id));
  const campuses = (campusRes.data || [])
    .filter((c) => scope.all || scope.campusIds.includes(c.id))
    .map((c) => ({ id: c.id, name: c.name || "Campus" }));
  const list = people.map((p) => ({
    id: p.id,
    name: p.full_name || p.email || "Name not set",
    email: p.email,
    role: p.role || "student",
    campusIds: byUser.get(p.id) || [],
  }));
  const gapRole = session.role === "owner" ? GAP_ROLE.owner : GAP_ROLE.admin;
  const gaps = !probe.error
    ? campuses
        .filter((c) => !list.some((p) => p.role === gapRole && p.campusIds.includes(c.id)))
        .map((c) => ({ campusId: c.id, name: c.name, role: gapRole }))
    : [];
  return { ready: !probe.error, buses, campuses, people: list, gaps };
}

export const teamCampusInput = z.object({
  userId: z.string().min(1).max(128),
  campusIds: z.array(z.string().min(1).max(64)).max(50),
});

export async function saveTeamCampuses(session: { userId: string }, input: z.infer<typeof teamCampusInput>) {
  return setUserCampuses(session.userId, input.userId, Array.from(new Set(input.campusIds)));
}

async function ownerBuses(): Promise<TeamBus[] | null> {
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const [b, t] = await Promise.all([
    (supabaseAdmin as any).from("buses").select("id, bus_number, campus_id").order("bus_number"),
    supabaseAdmin.from("trips").select("bus_id").gte("trip_date", today).not("status", "in", "(CANCELLED,COMPLETED)"),
  ]);
  if (b.error) return null; // campus_id column arrives with migration 20261217
  const busy = new Set((t.data || []).map((r) => r.bus_id));
  return ((b.data || []) as { id: number; bus_number: number; campus_id: string | null }[]).map((r) => ({
    id: r.id,
    number: r.bus_number,
    campusId: r.campus_id,
    hasUpcomingRuns: busy.has(r.id),
  }));
}

export const busCampusInput = z.object({ busId: z.number().int(), campusId: z.string().min(1).max(64) });

/** Owner: move a bus to another campus (rpc move_bus_to_campus, migration 20261217). */
export async function moveBusToCampus(actorId: string, input: z.infer<typeof busCampusInput>) {
  const { data, error } = await (supabaseAdmin as any).rpc("move_bus_to_campus", { p_actor: actorId, p_bus_id: input.busId, p_campus_id: input.campusId });
  if (error) {
    if (error.code === "PGRST202") return { ok: false as const, status: 503, error: "This needs the 20261217 database update. Ask the owner to run it." };
    console.error("[team] move bus failed:", error.code || error.message);
    return { ok: false as const, status: 500, error: "Could not move the bus." };
  }
  if (!data?.ok) return { ok: false as const, status: 409, error: String(data?.error || "Could not move the bus.") };
  return { ok: true as const };
}

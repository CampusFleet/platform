import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { ADMIN_ASSIGNABLE_ROLES } from "@/lib/security/campus-rules";
import { campusesByUser, getCampusScope, setUserCampuses } from "@/lib/security/campus-scope";

/**
 * Team page (/admin/team): who works on which campus (server-only).
 * Owner: administrators, transport admins, managers and engineers; every campus.
 * Admin: transport engineers, transport admins and managers; only the admin's own campuses can be given.
 * Rules are enforced again in rpc set_user_campuses.
 */
export const TEAM_ROLES_FOR_OWNER = ["admin", ...ADMIN_ASSIGNABLE_ROLES] as const;

export interface TeamPerson {
  id: string;
  name: string;
  email: string | null;
  role: string;
  campusIds: string[];
}
export interface TeamData {
  ready: boolean;
  /** Campuses the viewer may give (owner: all). */
  campuses: { id: string; name: string }[];
  people: TeamPerson[];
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
  const byUser = await campusesByUser(people.map((p) => p.id));
  return {
    ready: !probe.error,
    campuses: (campusRes.data || [])
      .filter((c) => scope.all || scope.campusIds.includes(c.id))
      .map((c) => ({ id: c.id, name: c.name || "Campus" })),
    people: people.map((p) => ({
      id: p.id,
      name: p.full_name || p.email || "Name not set",
      email: p.email,
      role: p.role || "student",
      campusIds: byUser.get(p.id) || [],
    })),
  };
}

export const teamCampusInput = z.object({
  userId: z.string().min(1).max(128),
  campusIds: z.array(z.string().min(1).max(64)).max(50),
});

export async function saveTeamCampuses(session: { userId: string }, input: z.infer<typeof teamCampusInput>) {
  return setUserCampuses(session.userId, input.userId, Array.from(new Set(input.campusIds)));
}

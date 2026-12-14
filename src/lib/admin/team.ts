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
const GAP_ROLES = { owner: ["admin"], admin: ["transport_admin", "transport_engineer"] } as const;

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
  /** Campuses (of the viewer) with nobody in a role they need: owner → no administrator; admin → no transport admin, no transport engineer (transit settings). */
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
  const gapRoles: readonly string[] = session.role === "owner" ? GAP_ROLES.owner : GAP_ROLES.admin;
  const gaps = !probe.error
    ? gapRoles.flatMap((role) =>
        campuses
          .filter((c) => !list.some((p) => p.role === role && p.campusIds.includes(c.id)))
          .map((c) => ({ campusId: c.id, name: c.name, role }))
      )
    : [];
  return { ready: !probe.error, campuses, people: list, gaps };
}

export const teamCampusInput = z.object({
  userId: z.string().min(1).max(128),
  campusIds: z.array(z.string().min(1).max(64)).max(50),
});

export async function saveTeamCampuses(session: { userId: string }, input: z.infer<typeof teamCampusInput>) {
  return setUserCampuses(session.userId, input.userId, Array.from(new Set(input.campusIds)));
}

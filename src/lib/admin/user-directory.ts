import { db } from "@/lib/supabaseClient";
import { getCampusScope, isAllCampusRole } from "@/lib/security/campus-scope";
import type { UserAccount, UserRole } from "@/lib/types";

export interface CampusOption {
  id: string;
  name: string;
}

export interface CampusGap {
  campusId: string;
  name: string;
  role: "admin" | "transport_admin" | "transport_engineer";
}

export interface DirectoryContext {
  users: UserAccount[];
  campuses: CampusOption[];
  actorCampus: CampusOption | null;
  gaps: CampusGap[];
}

/**
 * People for Accounts and roles (/super-admin/accounts, /admin/users, /transport-admin/system/users and
 * GET /api/admin/users), limited to the caller's campus.
 * - super_admin / developer: "All campuses" (users.campus_id = NULL)
 * - students: students_full.campus_id, else users.campus_id
 * - everyone else: users.campus_id (single source of truth, migration 20270111)
 * People with no campus yet stay visible so an admin / transport admin can claim them. Server-only.
 */
export async function listDirectoryContext(session: { userId: string; role: string }): Promise<DirectoryContext> {
  const [{ data: dbUsers, error }, { data: dbCampuses }, { data: students }] = await Promise.all([
    db.from("users").select("id, full_name, email, role, phone, campus_id, provider, created_at").order("created_at", { ascending: false }),
    db.from("campuses").select("id, name").order("name", { ascending: true }),
    db.from("students_full").select("user_id, email, campus, campus_id"),
  ]);
  if (error) throw new Error(error.message);
  const users = dbUsers || [];
  const campuses: CampusOption[] = (dbCampuses || []).map((c) => ({ id: c.id, name: c.name || c.id }));

  const campusName = new Map(campuses.map((c) => [c.id, c.name]));
  const nameOf = (id: string | null | undefined) => (id ? campusName.get(id) || null : null);
  const studentByUser = new Map<string, { campus: string | null; campus_id: string | null }>();
  const studentByEmail = new Map<string, { campus: string | null; campus_id: string | null }>();
  for (const s of (students || []) as Array<{ user_id: string | null; email: string | null; campus: string | null; campus_id: string | null }>) {
    if (s.user_id) studentByUser.set(s.user_id, s);
    if (s.email) studentByEmail.set(s.email.toLowerCase().trim(), s);
  }

  const scope = await getCampusScope(session);
  const actorCampus = !scope.all && scope.campusIds[0]
    ? campuses.find((c) => c.id === scope.campusIds[0]) || { id: scope.campusIds[0], name: scope.campusIds[0] }
    : null;

  const campusIdOf = (u: (typeof users)[number]): string | undefined => {
    if (isAllCampusRole(u.role)) return undefined;
    if (u.role === "student") {
      const s = studentByUser.get(u.id) || (u.email ? studentByEmail.get(u.email.toLowerCase().trim()) : undefined);
      return (s?.campus_id || u.campus_id) || undefined;
    }
    return u.campus_id || undefined;
  };
  const campusLabel = (u: (typeof users)[number]): string | undefined => {
    if (isAllCampusRole(u.role)) return "All campuses";
    if (u.role === "student") {
      const s = studentByUser.get(u.id) || (u.email ? studentByEmail.get(u.email.toLowerCase().trim()) : undefined);
      return nameOf(s?.campus_id) || s?.campus || nameOf(u.campus_id) || undefined;
    }
    return nameOf(u.campus_id) || undefined;
  };

  // People with no campus yet stay visible so an admin / transport admin can assign them.
  const inScope = (u: (typeof users)[number]) => {
    if (scope.all) return true;
    if (isAllCampusRole(u.role)) return false; // campus admins don't manage global roles
    const id = campusIdOf(u);
    return !id || scope.campusIds.includes(id);
  };

  const visibleCampuses = scope.all ? campuses : campuses.filter((c) => scope.campusIds.includes(c.id));
  const gapRoles: CampusGap["role"][] = session.role === "super_admin" ? ["admin"] : session.role === "admin" ? ["transport_admin", "transport_engineer"] : [];
  const gaps: CampusGap[] = gapRoles.flatMap((role) =>
    visibleCampuses
      .filter((c) => !users.some((u) => u.role === role && u.campus_id === c.id))
      .map((c) => ({ campusId: c.id, name: c.name, role }))
  );

  return {
    users: users.filter(inScope).map((u) => ({
      id: u.id,
      fullName: u.full_name || "User",
      email: u.email || "",
      role: (u.role || "student") as UserRole,
      phone: u.phone || undefined,
      campusId: campusIdOf(u),
      campus: campusLabel(u),
      provider: u.provider || "Not set",
      createdAt: u.created_at || new Date().toISOString(),
    })),
    campuses: visibleCampuses,
    actorCampus,
    gaps,
  };
}

export async function listDirectoryUsers(session: { userId: string; role: string }): Promise<UserAccount[]> {
  return (await listDirectoryContext(session)).users;
}

/** The caller's role as stored now (the sign-in cookie keeps the role it was issued with). */
export async function currentRoleOf(userId: string, fallback: string): Promise<string> {
  const { data } = await db.from("users").select("role").eq("id", userId).maybeSingle();
  return data?.role || fallback;
}

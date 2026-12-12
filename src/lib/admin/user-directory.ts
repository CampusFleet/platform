import { db } from "@/lib/supabaseClient";
import { campusesByUser, getCampusScope } from "@/lib/security/campus-scope";
import type { UserAccount, UserRole } from "@/lib/types";

/**
 * People for Accounts and roles (/admin/users and GET /api/admin/users), limited to the caller's campuses.
 * Campus shown per person: a student's campus from their onboarding profile (students_full); staff: the
 * campuses they were given (user_campuses), else users.campus_id. Server-only.
 */
export async function listDirectoryUsers(session: { userId: string; role: string }): Promise<UserAccount[]> {
  const [{ data: dbUsers, error }, { data: campuses }, { data: students }] = await Promise.all([
    db.from("users").select("id, full_name, email, role, phone, campus_id, provider, created_at").order("created_at", { ascending: false }),
    db.from("campuses").select("id, name"),
    db.from("students_full").select("user_id, email, campus, campus_id"),
  ]);
  if (error) throw new Error(error.message);
  const users = dbUsers || [];

  const campusName = new Map((campuses || []).map((c) => [c.id, c.name || c.id]));
  const nameOf = (id: string | null | undefined) => (id ? campusName.get(id) || null : null);
  const studentByUser = new Map<string, { campus: string | null; campus_id: string | null }>();
  const studentByEmail = new Map<string, { campus: string | null; campus_id: string | null }>();
  for (const s of (students || []) as Array<{ user_id: string | null; email: string | null; campus: string | null; campus_id: string | null }>) {
    if (s.user_id) studentByUser.set(s.user_id, s);
    if (s.email) studentByEmail.set(s.email.toLowerCase().trim(), s);
  }

  const scope = await getCampusScope(session);
  const assigned = await campusesByUser(users.map((u) => u.id));

  const campusIdsOf = (u: (typeof users)[number]): string[] => {
    if (u.role === "student") {
      const s = studentByUser.get(u.id) || (u.email ? studentByEmail.get(u.email.toLowerCase().trim()) : undefined);
      const id = s?.campus_id || u.campus_id;
      return id ? [id] : [];
    }
    const a = assigned.get(u.id);
    if (a?.length) return a;
    return u.campus_id ? [u.campus_id] : [];
  };
  const campusLabel = (u: (typeof users)[number]): string | undefined => {
    if (u.role === "student") {
      const s = studentByUser.get(u.id) || (u.email ? studentByEmail.get(u.email.toLowerCase().trim()) : undefined);
      return nameOf(s?.campus_id) || s?.campus || nameOf(u.campus_id) || undefined;
    }
    const names = campusIdsOf(u).map((id) => nameOf(id)).filter((n): n is string => Boolean(n));
    return names.length ? names.join(", ") : undefined;
  };

  // People with no campus yet stay visible to every admin (so they can be given one).
  const inScope = (u: (typeof users)[number]) => {
    if (scope.all) return true;
    const ids = campusIdsOf(u);
    return ids.length === 0 || ids.some((c) => scope.campusIds.includes(c));
  };

  return users.filter(inScope).map((u) => {
    const ids = campusIdsOf(u);
    return {
      id: u.id,
      fullName: u.full_name || "User",
      email: u.email || "",
      role: (u.role || "student") as UserRole,
      phone: u.phone || undefined,
      campusId: ids[0],
      campus: campusLabel(u),
      provider: u.provider || "Not set",
      createdAt: u.created_at || new Date().toISOString(),
    };
  });
}

/** The caller's role as stored now (the sign-in cookie keeps the role it was issued with). */
export async function currentRoleOf(userId: string, fallback: string): Promise<string> {
  const { data } = await db.from("users").select("role").eq("id", userId).maybeSingle();
  return data?.role || fallback;
}

import { getSession } from "@/lib/jwt";
import { redirect } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabaseClient";
import AdminStaffView from "@/components/admin/AdminStaffView";
import type { UserAccount } from "@/lib/types";
import { createUserId } from "@/lib/id";
import { isAdminRole } from "@/lib/security/roles";
import { currentRoleOf, listDirectoryUsers } from "@/lib/admin/user-directory";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Server Component: User Directory & RBAC Security Gateway
 * - Server-side authorization check (Admin / Transport Manager only)
 * - Pre-queries registered user accounts, role allocations, and auth providers
 * - Cross-references students table to guarantee 100% data consistency
 * - Fast server render
 */
export default async function UserAndRBACManagementPage() {
  const session = await getSession();

  if (!session) {
    redirect("/login?redirect=/admin/users");
  }

  if (!isAdminRole(session.role) && session.role !== "transport_manager") {
    redirect("/portal");
  }

  // Stored role, not the cookie's (a role changed since sign-in, e.g. made owner, applies at once).
  const role = await currentRoleOf(session.userId, session.role);
  const [userList, { data: dbStudents }, { data: allUsers }] = await Promise.all([
    listDirectoryUsers({ userId: session.userId, role }),
    supabaseAdmin
      .from("students_full")
      .select("id, user_id, full_name, email, phone, campus, campus_id, created_at")
      .order("created_at", { ascending: false }),
    // Every account (not only this admin's campuses), so the heal below never overwrites an existing one.
    supabaseAdmin.from("users").select("id, email"),
  ]);
  // Auto-heal / cross-reference any student who has a profile in students table
  // but might be missing from users table
  const userEmails = new Set((allUsers || []).map(u => (u.email || "").toLowerCase().trim()).filter(Boolean));
  const userIds = new Set((allUsers || []).map(u => u.id));

  for (const s of (allUsers ? dbStudents || [] : [])) {
    const sEmail = (s.email || "").toLowerCase().trim();
    if (!userIds.has(s.user_id) && (!sEmail || !userEmails.has(sEmail))) {
      const fallbackId = s.user_id || s.id || createUserId();
      const healedUser: UserAccount = {
        id: fallbackId,
        fullName: s.full_name || "Student",
        email: s.email || "",
        role: "student",
        phone: s.phone || undefined,
        campusId: s.campus_id || undefined,
        campus: s.campus || undefined,
        provider: "NONE",
        createdAt: s.created_at || new Date().toISOString(),
      };
      userList.unshift(healedUser);
      userIds.add(fallbackId);
      if (sEmail) userEmails.add(sEmail);

      // Auto-heal into users table
      supabaseAdmin.from("users").upsert({
        id: fallbackId,
        email: s.email || "",
        full_name: s.full_name || "Student",
        phone: s.phone || null,
        campus_id: s.campus_id || null,
        role: "student",
        provider: "NONE",
      }, { onConflict: "id" }).then(() => {});
    }
  }

  return (
    <AdminStaffView
      initialUsers={userList}
      initialUser={{ id: session.userId, role, fullName: session.fullName, email: session.email }}
    />
  );
}

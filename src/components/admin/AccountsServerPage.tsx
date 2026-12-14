import { getSession } from "@/lib/jwt";
import { redirect } from "next/navigation";
import AdminStaffView from "@/components/admin/AdminStaffView";
import { currentRoleOf, listDirectoryUsers } from "@/lib/admin/user-directory";



/**
 * Accounts and roles, server part (/owner/accounts and /admin/users). The owner gives owner, administrator and
 * developer roles; an administrator gives the roles below (src/lib/security/roles.ts). People are limited to
 * the caller's campuses (listDirectoryUsers).
 */
export async function AccountsServerPage({ portal }: { portal: "owner" | "admin" }) {
  const session = await getSession();

  if (!session) redirect(portal === "owner" ? "/login?redirect=/owner/accounts" : "/login?redirect=/admin/users");
  // Stored role, not the cookie's (a role changed since sign-in, e.g. made owner, applies at once).
  const role = await currentRoleOf(session.userId, session.role);
  if (role !== portal) redirect("/");
  // Accounts from the users table, scoped to the caller's campuses. (A page view never writes accounts.)
  const userList = await listDirectoryUsers({ userId: session.userId, role });

  return (
    <AdminStaffView
      initialUsers={userList}
      initialUser={{ id: session.userId, role, fullName: session.fullName, email: session.email }}
    />
  );
}

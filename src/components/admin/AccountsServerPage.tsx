import { getSession } from "@/lib/jwt";
import { redirect } from "next/navigation";
import AdminStaffView from "@/components/admin/AdminStaffView";
import { currentRoleOf, listDirectoryContext } from "@/lib/admin/user-directory";

/**
 * Accounts and roles, server part (/super-admin/accounts and /admin/users).
 * - super_admin: makes super_admin / admin / developer accounts and assigns each administrator's single campus.
 * - admin: makes roles below administrator; everyone they add or change gets the admin's campus.
 */
export async function AccountsServerPage({ portal }: { portal: "super_admin" | "admin" }) {
  const session = await getSession();

  if (!session) redirect(portal === "super_admin" ? "/login?redirect=/super-admin/accounts" : "/login?redirect=/admin/users");
  // Stored role, not the cookie's (a role changed since sign-in, e.g. made super_admin, applies at once).
  const role = await currentRoleOf(session.userId, session.role);
  if (role !== portal) redirect("/");
  const ctx = await listDirectoryContext({ userId: session.userId, role });

  return (
    <AdminStaffView
      initialUsers={ctx.users}
      initialUser={{ id: session.userId, role, fullName: session.fullName, email: session.email }}
      campuses={ctx.campuses}
      actorCampus={ctx.actorCampus}
      initialGaps={ctx.gaps}
    />
  );
}

import { getStaffServerData } from "@/lib/transport-admin-data";
import { currentRoleOf, listDirectoryContext } from "@/lib/admin/user-directory";
import StaffUsersView from "@/components/transport-admin/StaffUsersView";

export const dynamic = "force-dynamic";

export default async function StaffSystemUsersPage() {
  const { session } = await getStaffServerData("/transport-admin/system/users");
  // Use live DB role and campus-scoped directory (closes cross-campus user leak).
  const role = await currentRoleOf(session.userId, session.role);
  const ctx = await listDirectoryContext({ userId: session.userId, role });

  return (
    <StaffUsersView
      initialUsers={ctx.users}
      initialUser={{ id: session.userId, role, fullName: session.fullName, email: session.email }}
      actorCampus={ctx.actorCampus}
    />
  );
}

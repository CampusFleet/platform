import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { currentRoleOf } from "@/lib/admin/user-directory";
import { loadInterCampusTripsContext } from "@/lib/super-admin/inter-campus-trips";
import { SuperAdminInterCampusTripsView } from "@/components/super-admin/SuperAdminInterCampusTripsView";

export const metadata: Metadata = { title: "Inter-Campus Trips | CampusFleet" };
export const dynamic = "force-dynamic";

export default async function SuperAdminInterCampusTripsPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/super-admin/trips");
  const role = await currentRoleOf(session.userId, session.role);
  if (role !== "super_admin") redirect("/");
  const initial = await loadInterCampusTripsContext();
  return <SuperAdminInterCampusTripsView initial={initial} />;
}

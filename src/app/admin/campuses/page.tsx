import { getSession } from "@/lib/jwt";
import { redirect } from "next/navigation";
import { StaffCampusesView } from "@/components/transport-admin/StaffCampusesView";
import { loadCampusesPage } from "@/lib/admin/campuses-page";
import { Metadata } from "next";
import { isAdminRole } from "@/lib/security/roles";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Campuses & Zones | CampusFleet Master Admin",
};

export default async function AdminCampusesPage() {
  const session = await getSession();

  if (!session) {
    redirect("/login?redirect=/admin/campuses");
  }

  if (!isAdminRole(session.role)) redirect("/");

  const { campuses, transitZones, stops } = await loadCampusesPage(session);
  return (
    <StaffCampusesView
      initialCampuses={campuses}
      initialZones={transitZones}
      initialStops={stops}
      user={session}
      mode="admin"
    />
  );
}

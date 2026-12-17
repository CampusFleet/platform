import { getSession } from "@/lib/jwt";
import { redirect } from "next/navigation";
import { AdminZonesView } from "@/components/admin/AdminZonesView";
import { loadCampusesPage } from "@/lib/admin/campuses-page";
import { Metadata } from "next";
import { isAdminRole } from "@/lib/security/roles";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Zones | CampusFleet Admin",
};

export default async function AdminZonesPage() {
  const session = await getSession();

  if (!session) {
    redirect("/login?redirect=/admin/zones");
  }

  if (!isAdminRole(session.role)) redirect("/");

  const { campuses, transitZones, stops } = await loadCampusesPage(session);
  return (
    <AdminZonesView
      initialCampus={campuses[0] ?? null}
      initialZones={transitZones}
      initialStops={stops}
    />
  );
}

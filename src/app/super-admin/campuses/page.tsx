import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { StaffCampusesView } from "@/components/transport-admin/StaffCampusesView";
import { loadCampusesPage } from "@/lib/admin/campuses-page";

export const metadata: Metadata = { title: "Campuses | Super Admin | CampusFleet" };
export const dynamic = "force-dynamic";

/** Super Admin: add and delete campuses (administrators edit details and fee zones on /admin/campuses). */
export default async function SuperAdminCampusesPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/super-admin/campuses");
  if (session.role !== "super_admin") redirect("/");
  const { campuses, transitZones, stops } = await loadCampusesPage(session);
  return <StaffCampusesView initialCampuses={campuses} initialZones={transitZones} initialStops={stops} user={session} mode="super_admin" />;
}

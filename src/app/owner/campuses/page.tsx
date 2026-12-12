import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { StaffCampusesView } from "@/components/transport-admin/StaffCampusesView";
import { loadCampusesPage } from "@/lib/admin/campuses-page";

export const metadata: Metadata = { title: "Campuses | Owner | CampusFleet" };
export const dynamic = "force-dynamic";

/** Owner: add, delete and make primary (administrators edit details and fee zones on /admin/campuses). */
export default async function OwnerCampusesPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/owner/campuses");
  if (session.role !== "owner") redirect("/");
  const { campuses, transitZones, stops } = await loadCampusesPage(session);
  return <StaffCampusesView initialCampuses={campuses} initialZones={transitZones} initialStops={stops} user={session} mode="owner" />;
}

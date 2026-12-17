import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import SuperAdminInterCampusRoutesView from "@/components/super-admin/SuperAdminInterCampusRoutesView";
import { loadSuperAdminInterCampusRoutesData } from "@/lib/super-admin/routes";

export const metadata: Metadata = { title: "Inter-campus routes | Super Admin | CampusFleet" };
export const dynamic = "force-dynamic";

/** Super Admin: create and manage Campus ⇄ Campus routes across campuses. */
export default async function SuperAdminRoutesPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/super-admin/routes");
  if (session.role !== "super_admin") redirect("/");
  const initialData = await loadSuperAdminInterCampusRoutesData();
  return <SuperAdminInterCampusRoutesView initialData={initialData} />;
}

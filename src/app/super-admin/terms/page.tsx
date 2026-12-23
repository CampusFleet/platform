import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { SuperAdminTermsView } from "@/components/super-admin/SuperAdminTermsView";
import { listTermsVersions, termsContactEmail } from "@/lib/terms-server";
export const metadata: Metadata = { title: "Terms and Conditions | Super Admin | CampusFleet" };
export const dynamic = "force-dynamic";
/** Super Admin: publish Terms and Conditions updates with an effective date (emails every user). */
export default async function SuperAdminTermsPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/super-admin/terms");
  if (session.role !== "super_admin") redirect("/");
  const versions = await listTermsVersions();
  return <SuperAdminTermsView initialVersions={versions} contactEmail={termsContactEmail()} />;
}

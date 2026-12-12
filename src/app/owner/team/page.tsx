import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { getTeam } from "@/lib/admin/team";
import { TeamView } from "@/components/admin/TeamView";

export const metadata: Metadata = { title: "Administrators and campuses | CampusFleet" };
export const dynamic = "force-dynamic";

/** Owner: which campuses each administrator runs; buses by campus. */
export default async function OwnerTeamPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/owner/team");
  if (session.role !== "owner") redirect("/");
  return <TeamView initial={await getTeam(session)} isOwner accountsHref="/owner/accounts" />;
}

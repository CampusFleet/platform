import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { isAdminRole } from "@/lib/security/roles";
import { getTeam } from "@/lib/admin/team";
import { TeamView } from "@/components/admin/TeamView";

export const metadata: Metadata = { title: "Team and campuses | CampusFleet" };
export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/admin/team");
  if (!isAdminRole(session.role)) redirect("/");
  return <TeamView initial={await getTeam(session)} isOwner={session.role === "owner"} />;
}

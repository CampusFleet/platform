import type { Metadata } from "next";
import { ArrowLeftRight, Building2, FileText, Fuel, History, Route, Users } from "lucide-react";
import { HubDashboardView, type HubGroup } from "@/components/common/HubDashboardView";
import { SuperAdminHubStatus } from "@/components/super-admin/SuperAdminHubStatus";
import { loadSuperAdminHubStatus } from "@/lib/super-admin/hub-status";
export const metadata: Metadata = { title: "Super Admin | CampusFleet" };
export const dynamic = "force-dynamic";
const groups: HubGroup[] = [
  {
    label: "Campuses and trips",
    modules: [
      { title: "Campuses", description: "Add and remove campuses", icon: Building2, href: "/super-admin/campuses" },
      { title: "Inter-campus trips", description: "Schedule occasional campus-to-campus shuttles, with route and bus allocated automatically", icon: ArrowLeftRight, href: "/super-admin/trips" },
      { title: "Inter-campus routes", description: "Create and manage the shuttle corridors between your campuses", icon: Route, href: "/super-admin/routes" },
    ],
  },
  {
    label: "People and policy",
    modules: [
      { title: "Accounts", description: "Make super admins, administrators and developers, and assign each administrator a campus", icon: Users, href: "/super-admin/accounts" },
      { title: "Terms and conditions", description: "Publish new terms with a start date and email every user, who must accept them or delete their account", icon: FileText, href: "/super-admin/terms" },
    ],
  },
  {
    label: "Records",
    modules: [
      { title: "Fuel", description: "Read-only view of fuel use, km/L and cost for every campus's buses, entered by transport admins", icon: Fuel, href: "/super-admin/fuel" },
      { title: "Audit log", description: "Every change, with the name and role of the person who made it", icon: History, href: "/super-admin/audit" },
    ],
  },
];
/** Super Admin hub. Everything else is run by the administrators of each campus. Access is checked in layout.tsx. */
export default async function SuperAdminHome() {
  const status = await loadSuperAdminHubStatus();
  return (
    <HubDashboardView
      title="Super Admin"
      subtitle="Campuses, inter-campus trips and administrators. Everything else is run by each campus's administrators."
      summary={<SuperAdminHubStatus status={status} />}
      groups={groups}
    />
  );
}

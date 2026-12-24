import type { Metadata } from "next";
import { ArrowLeftRight, Building2, FileText, Fuel, History, Route, Users } from "lucide-react";
import { HubDashboardView, type HubModule } from "@/components/common/HubDashboardView";

export const metadata: Metadata = { title: "Super Admin | CampusFleet" };

const modules: HubModule[] = [
  { title: "Campuses", description: "Add and remove campuses.", icon: Building2, href: "/super-admin/campuses" },
  { title: "Inter-campus trips", description: "Schedule occasional campus-to-campus shuttles with automatic route and bus allocation.", icon: ArrowLeftRight, href: "/super-admin/trips" },
  { title: "Inter-campus routes", description: "Create and manage shuttle corridors connecting your campuses.", icon: Route, href: "/super-admin/routes" },
  { title: "Accounts", description: "Make super admins, administrators and developers, and assign each administrator a campus.", icon: Users, href: "/super-admin/accounts" },
  { title: "Terms and Conditions", description: "Publish updated terms with a start date. Every user is emailed and must accept or delete their account.", icon: FileText, href: "/super-admin/terms" },
  { title: "Fuel", description: "Fuel use, km/L and cost of every campus's buses (read only; transport admins manage it).", icon: Fuel, href: "/super-admin/fuel" },
  { title: "Audit log", description: "See every change, with the name and role of the person who made it.", icon: History, href: "/super-admin/audit" },
];

/** Super Admin hub. Everything else is run by the administrators of each campus. */
export default function SuperAdminHome() {
  return <HubDashboardView title="Super Admin" subtitle="Campuses, inter-campus trips, and administrators." modules={modules} />;
}

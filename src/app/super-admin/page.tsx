import type { Metadata } from "next";
import { Building2, CheckCircle2, History, Route, Users } from "lucide-react";
import { HubDashboardView, type HubModule } from "@/components/common/HubDashboardView";

export const metadata: Metadata = { title: "Super Admin | CampusFleet" };

const modules: HubModule[] = [
  { title: "Campuses", description: "Add and remove campuses.", icon: Building2, href: "/super-admin/campuses" },
  { title: "Inter-campus routes", description: "Create and manage shuttle corridors connecting your campuses.", icon: Route, href: "/super-admin/routes" },
  { title: "Accounts", description: "Make super admins, administrators and developers, and assign each administrator a campus.", icon: Users, href: "/super-admin/accounts" },
  { title: "Approvals", description: "Students on special shifts that travel between campuses wait here for you.", icon: CheckCircle2, href: "/super-admin/approvals" },
  { title: "Audit log", description: "See every change, with the name and role of the person who made it.", icon: History, href: "/super-admin/audit" },
];

/** Super Admin hub. Everything else is run by the administrators of each campus. */
export default function SuperAdminHome() {
  return <HubDashboardView title="Super Admin" subtitle="Campuses, administrators and approvals." modules={modules} />;
}

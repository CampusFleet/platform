import type { Metadata } from "next";
import { Building2, CheckCircle2, History, Users } from "lucide-react";
import { HubDashboardView, type HubModule } from "@/components/common/HubDashboardView";

export const metadata: Metadata = { title: "Owner | CampusFleet" };

const modules: HubModule[] = [
  { title: "Campuses", description: "Add and remove campuses.", icon: Building2, href: "/owner/campuses" },
  { title: "Accounts", description: "Make owners, administrators and developers, and assign each administrator a campus.", icon: Users, href: "/owner/accounts" },
  { title: "Approvals", description: "Students on special shifts that travel between campuses wait here for you.", icon: CheckCircle2, href: "/owner/approvals" },
  { title: "Audit log", description: "See every change, with the name and role of the person who made it.", icon: History, href: "/owner/audit" },
];

/** Owner hub. Everything else is run by the administrators of each campus. */
export default function OwnerHome() {
  return <HubDashboardView title="Owner" subtitle="Campuses, administrators and approvals." modules={modules} />;
}

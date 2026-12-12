import { HubDashboardView, HubModule } from "@/components/common/HubDashboardView";
import { Wrench, Users, Building2, Compass, Banknote, History, UserCog, CheckCircle2 } from "lucide-react";
import { getSession } from "@/lib/jwt";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin Hub | CampusFleet",
};

const adminModules: HubModule[] = [
  {
    title: "Staff payroll",
    description: "Set pay, bonuses and bank or UPI details, and schedule salary payouts.",
    icon: Banknote,
    href: "/admin/salary"
  },
  {
    title: "Maintenance",
    description: "Review repair requests and track their status.",
    icon: Wrench,
    href: "/admin/maintenance"
  },
  {
    title: "Accounts and roles",
    description: "Add staff, change roles and remove accounts.",
    icon: Users,
    href: "/admin/users"
  },
  {
    title: "Team and campuses",
    description: "Give campuses to administrators, transport engineers and transport staff. Each sees only their campuses.",
    icon: UserCog,
    href: "/admin/team"
  },
  {
    title: "Campuses and zones",
    description: "Set campus locations, arrival gates and fare zones.",
    icon: Building2,
    href: "/admin/campuses"
  },
  {
    title: "Audit log",
    description: "See every change, with the name and role of the person who made it.",
    icon: History,
    href: "/admin/audit"
  },
  {
    title: "Transport Admin Desk",
    description: "Bus fees, student passes and office records.",
    icon: Building2,
    href: "/transport-admin"
  },
  {
    title: "Transport Manager Console",
    description: "Buses, crew, routes and schedules.",
    icon: Compass,
    href: "/transport-manager"
  }
];

export const dynamic = "force-dynamic";
const ownerModules: HubModule[] = [
  {
    title: "Approvals",
    description: "Students on special shifts that travel between campuses wait here for your approval.",
    icon: CheckCircle2,
    href: "/admin/approvals",
  },
];
export default async function AdminPage() {
  const session = await getSession();
  const isOwner = session?.role === "owner";
  return (
    <HubDashboardView
      title={isOwner ? "Owner" : "Admin"}
      subtitle="Choose what you want to manage."
      modules={isOwner ? [...ownerModules, ...adminModules] : adminModules}
    />
  );
}

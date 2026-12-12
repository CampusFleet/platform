import { HubDashboardView, HubModule } from "@/components/common/HubDashboardView";
import { Wrench, Users, Building2, Banknote, History, UserCog } from "lucide-react";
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
    description: "Give your campuses to transport engineers and transport staff. Each sees only their campuses.",
    icon: UserCog,
    href: "/admin/team"
  },
  {
    title: "Campuses and zones",
    description: "Edit your campuses' details and fee zones.",
    icon: Building2,
    href: "/admin/campuses"
  },
  {
    title: "Audit log",
    description: "See every change, with the name and role of the person who made it.",
    icon: History,
    href: "/admin/audit"
  },
];

export default function AdminPage() {
  return <HubDashboardView title="Admin" subtitle="Choose what you want to manage." modules={adminModules} />;
}

import { HubDashboardView, HubModule } from "@/components/common/HubDashboardView";
import { Wrench, Users, Layers, Banknote, History } from "lucide-react";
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
    description: "Add staff, change roles and remove accounts. Everyone you manage uses your campus.",
    icon: Users,
    href: "/admin/users"
  },
  {
    title: "Zones",
    description: "Set fee zones, pass prices and boarding stops for your campus.",
    icon: Layers,
    href: "/admin/zones"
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

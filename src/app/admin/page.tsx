import { HubDashboardView, HubModule } from "@/components/common/HubDashboardView";
import { Wrench, Users, Building2, Compass, Banknote, History } from "lucide-react";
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

export default function AdminPage() {
  return (
    <HubDashboardView 
      title="Admin" 
      subtitle="Choose what you want to manage."
      modules={adminModules}
    />
  );
}

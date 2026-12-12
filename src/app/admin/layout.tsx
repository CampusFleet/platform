"use client";

import React, { useState, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { store } from "@/lib/client-store";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { MobileBottomNav } from "@/components/common/MobileBottomNav";

import {
  Wrench,
  Users,
  AlertTriangle,
  ArrowRight,
  ShieldCheck,
  Home,
  Compass,
  Building2,
  Banknote,
  History,
} from "lucide-react";
import Link from "next/link";
import { isAdminRole } from "@/lib/security/roles";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [currentUser, setCurrentUser] = useState<any>(() => store.getCurrentUser());

  useEffect(() => {
    const unsub = store.subscribe(() => {
      setCurrentUser(store.getCurrentUser());
    });
    return unsub;
  }, []);

  // Access Barrier: Only Master Admin can access the Admin Portal
  const isAdmin = isAdminRole(currentUser?.role);
  if (currentUser && !isAdmin) {
    const role = currentUser.role;
    const isTransportAdmin = role === "transport_admin";
    const isTransportManager = role === "transport_manager";
    const isDriver = role === "driver";
    const isConductor = role === "conductor";

    const targetPortal = isTransportAdmin
      ? "/transport-admin"
      : isTransportManager
      ? "/transport-manager"
      : isDriver
      ? "/driver"
      : isConductor
      ? "/conductor"
      : "/portal";

    const targetLabel = isTransportAdmin
      ? "Go to Transport Admin Desk"
      : isTransportManager
      ? "Go to Transport Manager Console"
      : isDriver
      ? "Go to Driver Cockpit"
      : isConductor
      ? "Go to Conductor Console"
      : "Go to Student Portal";

    return (
      <main id="main" className="min-h-dvh bg-background text-foreground flex items-center justify-center p-4 sm:p-6">
        <div className="max-w-md w-full bg-card rounded-2xl p-6 sm:p-8 border border-border shadow-sm text-center space-y-4">
          <div aria-hidden className="w-16 h-16 rounded-2xl bg-danger-soft text-danger flex items-center justify-center mx-auto">
            <AlertTriangle className="w-8 h-8" />
          </div>
          <h1 className="text-xl font-bold">Admins only</h1>
          <p className="text-sm text-muted-foreground">
            {isTransportAdmin
              ? "Transport admins work in the Transport Admin Desk."
              : isTransportManager
              ? "Transport managers work in the Transport Manager Console."
              : isDriver
              ? "Drivers work in the Driver Cockpit."
              : isConductor
              ? "Conductors work in the Conductor Console."
              : "You need an admin account to open this page."}
          </p>
          <Link
            href={targetPortal}
            className="inline-flex items-center justify-center gap-2 w-full h-11 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <span>{targetLabel}</span>
            <ArrowRight aria-hidden className="w-4 h-4" />
          </Link>
        </div>
      </main>
    );
  }

  // Define the sub-portals for Admin
  const subPortals = {
    maintenance: {
      title: "Maintenance",
      items: [
        { href: "/admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/admin/maintenance", label: "Workshop", shortLabel: "Workshop", icon: Wrench },
        { href: "/transport-admin", label: "Transport Admin", shortLabel: "Admin Desk", icon: ShieldCheck },
        { href: "/transport-manager", label: "Transport Manager", shortLabel: "Fleet Ops", icon: Compass },
      ]
    },
    users: {
      title: "Accounts and roles",
      items: [
        { href: "/admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/admin/users", label: "User Accounts", shortLabel: "Users", icon: Users },
        { href: "/admin/team", label: "Team and campuses", shortLabel: "Team", icon: Users },
        { href: "/admin/campuses", label: "Campuses & Zones", shortLabel: "Campuses", icon: Building2 },
        { href: "/admin/audit", label: "Audit log", shortLabel: "Audit", icon: History },
        { href: "/transport-admin", label: "Transport Admin", shortLabel: "Admin Desk", icon: ShieldCheck },
      ]
    },
    campuses: {
      title: "Campuses and zones",
      items: [
        { href: "/admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/admin/campuses", label: "Campuses & Zones", shortLabel: "Campuses", icon: Building2 },
        { href: "/admin/users", label: "User Accounts", shortLabel: "Users", icon: Users },
        { href: "/admin/maintenance", label: "Workshop", shortLabel: "Workshop", icon: Wrench },
      ]
    },
    audit: {
      title: "Audit log",
      items: [
        { href: "/admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/admin/audit", label: "Audit log", shortLabel: "Audit", icon: History },
        { href: "/admin/users", label: "User Accounts", shortLabel: "Users", icon: Users },
        { href: "/transport-admin", label: "Transport Admin", shortLabel: "Admin Desk", icon: ShieldCheck },
      ]
    },
    salary: {
      title: "Staff payroll",
      items: [
        { href: "/admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/admin/salary", label: "Staff Payroll", shortLabel: "Payroll", icon: Banknote },
        { href: "/admin/users", label: "Accounts & Roles", shortLabel: "Accounts", icon: Users },
        { href: "/transport-admin", label: "Transport Admin Desk", shortLabel: "Admin Desk", icon: ShieldCheck },
      ]
    }
  };

  // Determine active sub-portal navigation based on pathname (empty on hub root to avoid duplicating card access)
  let currentNavLinks: any[] = [];
  let currentTitle = "Admin";

  if (pathname.startsWith("/admin/maintenance")) {
    currentNavLinks = subPortals.maintenance.items;
    currentTitle = subPortals.maintenance.title;
  } else if (pathname.startsWith("/admin/users") || pathname.startsWith("/admin/team")) {
    currentNavLinks = subPortals.users.items;
    currentTitle = subPortals.users.title;
  } else if (pathname.startsWith("/admin/campuses")) {
    currentNavLinks = subPortals.campuses.items;
    currentTitle = subPortals.campuses.title;
  } else if (pathname.startsWith("/admin/audit")) {
    currentNavLinks = subPortals.audit.items;
    currentTitle = subPortals.audit.title;
  } else if (pathname.startsWith("/admin/salary")) {
    currentNavLinks = subPortals.salary.items;
    currentTitle = subPortals.salary.title;
  }

  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col pb-16 md:pb-6 overflow-x-clip">
      
      <UnifiedAppHeader
        role="admin"
        portalTitle={currentTitle}
        portalSubtitle="Admin"
        navLinks={currentNavLinks}
      />

      {/* Main Content Viewport */}
      <main id="main" className="flex-1 w-full max-w-6xl mx-auto p-4 sm:p-6 lg:p-8 min-w-0">
        {children}
      </main>

      {/* Render mobile bottom dock only when inside a subportal with items */}
      {currentNavLinks.length > 0 && (
        <MobileBottomNav 
          isPaymentApproved={true} 
          navItems={currentNavLinks} 
        />
      )}
    </div>
  );
}

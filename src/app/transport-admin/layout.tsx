"use client";

import React, { useState, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { store } from "@/lib/client-store";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { MobileBottomNav } from "@/components/common/MobileBottomNav";
import { 
  CreditCard, 
  GraduationCap, 
  Wrench, 
  Shield, 
  Home, 
  QrCode, 
  CalendarCheck, 
  BookOpen, 
  Building2, 
  Users, 
  FileBarChart,
  Compass,
  BusFront,
  Route,
  TrendingUp,
  History,
  MapPin,
  Navigation,
  Settings2,
  Cpu,
  Clock,
  Banknote,
  Fuel,
  ShieldCheck,
} from "lucide-react";

export default function StaffLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  // Welcome guide only for transport admins (not admins or managers passing through this desk).
  const [role, setRole] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setRole(store.getCurrentUser()?.role ?? null);
    read();
    return store.subscribe(read);
  }, []);

  // 1. Define all desk sub-portal link definitions for Transport Admin (Staff)
  const subPortals = {
    billing: {
      title: "Bus Fees",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/billing", label: "Fees and payments", shortLabel: "Fees", icon: CreditCard },
      ]
    },
    academics: {
      title: "Students & Passes",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/academics/students", label: "Student List", shortLabel: "Students", icon: GraduationCap },
        { href: "/transport-admin/academics/reservations", label: "Daily Bookings", shortLabel: "Bookings", icon: CalendarCheck },
        { href: "/transport-admin/classes", label: "Classes & Batches", shortLabel: "Classes", icon: BookOpen },
        { href: "/transport-admin/student-trust", label: "Student trust", shortLabel: "Trust", icon: ShieldCheck },
      ]
    },
    trust: {
      title: "Student trust",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/student-trust", label: "Student trust", shortLabel: "Trust", icon: ShieldCheck },
        { href: "/transport-admin/academics/students", label: "Student List", shortLabel: "Students", icon: GraduationCap },
        { href: "/transport-admin/settings", label: "Settings", shortLabel: "Settings", icon: Settings2 },
      ]
    },
    classes: {
      title: "Classes & Batches",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/classes", label: "Classes & Batches", shortLabel: "Classes", icon: BookOpen },
        { href: "/transport-admin/academics/students", label: "Student List", shortLabel: "Students", icon: GraduationCap },
      ]
    },
    maintenance: {
      title: "Bus Repairs",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/maintenance", label: "Repair Log", shortLabel: "Repairs", icon: Wrench },
      ]
    },
    buses: {
      title: "Bus Fleet",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/buses", label: "Bus Fleet", shortLabel: "Buses", icon: BusFront },
        { href: "/transport-admin/live", label: "Live fleet", shortLabel: "Live", icon: MapPin },
        { href: "/transport-admin/bus-routes", label: "Bus routes", shortLabel: "Routes", icon: Route },
        { href: "/transport-admin/demand", label: "Passenger demand", shortLabel: "Demand", icon: TrendingUp },
        { href: "/transport-admin/crew", label: "Bus crew", shortLabel: "Crew", icon: Users },
      ]
    },
    crew: {
      title: "Bus crew",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/crew", label: "Bus crew", shortLabel: "Crew", icon: Users },
        { href: "/transport-admin/teachers", label: "Teachers on the bus", shortLabel: "Teachers", icon: Users },
        { href: "/transport-admin/buses", label: "Bus Fleet", shortLabel: "Buses", icon: BusFront },
      ]
    },
    audit: {
      title: "Audit log",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/audit", label: "Audit log", shortLabel: "Audit", icon: History },
      ]
    },
    routes: {
      title: "Routes & Corridors",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/routes", label: "GIS Corridors & Stops", shortLabel: "Corridors", icon: Route },
        { href: "/transport-admin/routes/locations", label: "Campuses", shortLabel: "Campuses", icon: Building2 },
        { href: "/transport-admin/bus-routes", label: "Bus routes", shortLabel: "Assign", icon: BusFront },
        { href: "/transport-admin/demand", label: "Passenger demand", shortLabel: "Demand", icon: TrendingUp },
      ]
    },
    trips: {
      title: "Shifts and trips",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/trips", label: "Trips", shortLabel: "Trips", icon: Navigation },
        { href: "/transport-admin/shifts", label: "Shifts", shortLabel: "Shifts", icon: Clock },
      ]
    },
    shifts: {
      title: "Shifts and trips",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/trips", label: "Trips", shortLabel: "Trips", icon: Navigation },
        { href: "/transport-admin/shifts", label: "Shifts", shortLabel: "Shifts", icon: Clock },
      ]
    },
    system: {
      title: "Accounts & Reports",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/system/users", label: "User Accounts", shortLabel: "Users", icon: Users },
        { href: "/transport-admin/system/reports", label: "Download Reports", shortLabel: "Reports", icon: FileBarChart },
      ]
    },
    rfid: {
      title: "Door cameras",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/esp32", label: "Door cameras", shortLabel: "Cameras", icon: Cpu },
        { href: "/transport-admin/academics/students", label: "Student List", shortLabel: "Students", icon: GraduationCap },
      ]
    },
    fuel: {
      title: "Fuel",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/fuel", label: "Fuel", shortLabel: "Fuel", icon: Fuel },
        { href: "/transport-admin/buses", label: "Bus Fleet", shortLabel: "Buses", icon: BusFront },
      ]
    },
    salary: {
      title: "Staff Payroll & Salary Automation",
      items: [
        { href: "/transport-admin", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-admin/salary", label: "Staff Payroll", shortLabel: "Payroll", icon: Banknote },
        { href: "/transport-admin/system/users", label: "User Accounts", shortLabel: "Users", icon: Users },
      ]
    }
  };

  // 2. Determine current context based on URL (empty on hub root to avoid duplicating card access)
  let currentNavLinks: any[] = [];
  let currentTitle = "Transport Admin Desk";

  if (pathname.startsWith("/transport-admin/fuel")) {
    currentNavLinks = subPortals.fuel.items;
    currentTitle = subPortals.fuel.title;
  } else if (pathname.startsWith("/transport-admin/salary")) {
    currentNavLinks = subPortals.salary.items;
    currentTitle = subPortals.salary.title;
  } else if (pathname.startsWith("/transport-admin/esp32")) {
    currentNavLinks = subPortals.rfid.items;
    currentTitle = subPortals.rfid.title;
  } else if (pathname.startsWith("/transport-admin/buses") || pathname.startsWith("/transport-admin/bus-routes") || pathname.startsWith("/transport-admin/demand") || pathname.startsWith("/transport-admin/live")) {
    currentNavLinks = subPortals.buses.items;
    currentTitle = subPortals.buses.title;
  } else if (pathname.startsWith("/transport-admin/crew") || pathname.startsWith("/transport-admin/teachers")) {
    currentNavLinks = subPortals.crew.items;
    currentTitle = subPortals.crew.title;
  } else if (pathname.startsWith("/transport-admin/audit")) {
    currentNavLinks = subPortals.audit.items;
    currentTitle = subPortals.audit.title;
  } else if (pathname.startsWith("/transport-admin/routes")) {
    currentNavLinks = subPortals.routes.items;
    currentTitle = subPortals.routes.title;
  } else if (pathname.startsWith("/transport-admin/shifts")) {
    currentNavLinks = subPortals.shifts.items;
    currentTitle = subPortals.shifts.title;
  } else if (pathname.startsWith("/transport-admin/trips")) {
    currentNavLinks = subPortals.trips.items;
    currentTitle = subPortals.trips.title;
  } else if (pathname.startsWith("/transport-admin/billing")) {
    currentNavLinks = subPortals.billing.items;
    currentTitle = subPortals.billing.title;
  } else if (pathname.startsWith("/transport-admin/classes")) {
    currentNavLinks = subPortals.classes.items;
    currentTitle = subPortals.classes.title;
  } else if (pathname.startsWith("/transport-admin/student-trust")) {
    currentNavLinks = subPortals.trust.items;
    currentTitle = subPortals.trust.title;
  } else if (pathname.startsWith("/transport-admin/academics")) {
    currentNavLinks = subPortals.academics.items;
    currentTitle = subPortals.academics.title;
  } else if (pathname.startsWith("/transport-admin/maintenance")) {
    currentNavLinks = subPortals.maintenance.items;
    currentTitle = subPortals.maintenance.title;
  } else if (pathname.startsWith("/transport-admin/system")) {
    currentNavLinks = subPortals.system.items;
    currentTitle = subPortals.system.title;
  }

  const isHubRoot = pathname === "/transport-admin";

  return (
    <div className={`min-h-[100dvh] bg-background text-foreground flex flex-col ${isHubRoot ? "pb-6" : "pb-16 md:pb-6"} overflow-x-clip transition-colors`}>
      
      <UnifiedAppHeader
        role="transport_admin"
        portalTitle={currentTitle}
        portalSubtitle="CampusFleet Admin Console"
        navLinks={currentNavLinks}
        mobilePrimaryAction={{
          label: "Live fleet",
          href: "/transport-admin/live",
          subtitle: "Where every bus is now",
          icon: MapPin,
        }}
      />

      {/* Main Content Viewport */}
      <main id="main" tabIndex={-1} className="flex-1 w-full min-w-0 mx-auto p-4 sm:p-6 lg:p-8 focus:outline-none">
        {children}
      </main>

      {/* Show sleek bottom navigation dock only when inside a desk sub-portal */}
      {!isHubRoot && (
        <MobileBottomNav 
          isPaymentApproved={true} 
          navItems={currentNavLinks} 
        />
      )}
    </div>
  );
}

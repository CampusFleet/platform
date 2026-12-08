"use client";

import React, { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { store } from "@/lib/client-store";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { MobileBottomNav } from "@/components/common/MobileBottomNav";
import {
  BusFront,
  Navigation,
  BarChart3,
  GitMerge,
  Home,
  Users,
  GitBranch,
  Radio,
  ShieldAlert,
  Video,
  QrCode,
  History,
} from "lucide-react";
import { SecurityThreatAlertBanner } from "@/components/transport-manager/SecurityThreatAlertBanner";

export default function TransportManagerLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [currentUser, setCurrentUser] = useState<any>(() => store.getCurrentUser());

  useEffect(() => {
    const unsub = store.subscribe(() => {
      setCurrentUser(store.getCurrentUser());
    });
    return unsub;
  }, []);

  // 1. Define sub-portal link definitions for each Transport Manager card
  const subPortals = {
    scan: {
      title: "Scan a pass",
      subtitle: "Board a student from their backup pass",
      items: [
        { href: "/transport-manager", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-manager/scan", label: "Scan a pass", shortLabel: "Scan", icon: QrCode },
        { href: "/transport-manager/live", label: "Live fleet", shortLabel: "Live", icon: Radio },
        { href: "/transport-manager/trips", label: "Today's trips", shortLabel: "Trips", icon: Navigation },
      ],
    },
    live: {
      title: "Live fleet",
      subtitle: "Where every bus is right now",
      items: [
        { href: "/transport-manager", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-manager/live", label: "Live fleet", shortLabel: "Live", icon: Radio },
        { href: "/transport-manager/buses", label: "Bus monitor", shortLabel: "Buses", icon: Video },
        { href: "/transport-manager/scan", label: "Scan a pass", shortLabel: "Scan", icon: QrCode },
      ],
    },
    buses: {
      title: "Bus monitor",
      subtitle: "Cameras, recordings, alerts and boarding",
      items: [
        { href: "/transport-manager", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-manager/buses", label: "Bus monitor", shortLabel: "Buses", icon: Video },
        { href: "/transport-manager/live", label: "Live fleet", shortLabel: "Live", icon: Radio },
        { href: "/transport-manager/security", label: "Security", shortLabel: "Security", icon: ShieldAlert },
      ],
    },
    trips: {
      title: "Today's trips",
      subtitle: "Dispatch board and crew",
      items: [
        { href: "/transport-manager", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-manager/trips", label: "Today's trips", shortLabel: "Trips", icon: Navigation },
        { href: "/transport-manager/bus-routes", label: "Bus routes", shortLabel: "Routes", icon: Navigation },
        { href: "/transport-manager/crew", label: "Bus crew", shortLabel: "Crew", icon: Users },
      ],
    },
    drivers: {
      title: "Crew and routes",
      subtitle: "Who drives which bus on which route",
      items: [
        { href: "/transport-manager", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-manager/crew", label: "Bus crew", shortLabel: "Crew", icon: Users },
        { href: "/transport-manager/bus-routes", label: "Bus routes", shortLabel: "Routes", icon: Navigation },
        { href: "/transport-manager/teachers", label: "Teachers on the bus", shortLabel: "Teachers", icon: Users },
      ],
    },
    demand: {
      title: "Passenger demand",
      subtitle: "Seat demand per route",
      items: [
        { href: "/transport-manager", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-manager/demand", label: "Route demand", shortLabel: "Demand", icon: BarChart3 },
      ],
    },
    combine: {
      title: "Combine buses",
      subtitle: "Merge lightly used buses",
      items: [
        { href: "/transport-manager", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-manager/combine-buses", label: "Combine buses", shortLabel: "Combine", icon: GitMerge },
      ],
    },
    security: {
      title: "Security",
      subtitle: "Boarding alerts and Face ID",
      items: [
        { href: "/transport-manager", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-manager/security", label: "Security", shortLabel: "Security", icon: ShieldAlert },
        { href: "/transport-manager/face-metrics", label: "Face ID metrics", shortLabel: "Metrics", icon: BarChart3 },
        { href: "/transport-manager/live", label: "Live fleet", shortLabel: "Live", icon: Radio },
      ],
    },
    audit: {
      title: "Audit log",
      subtitle: "Who changed what, by name and role",
      items: [
        { href: "/transport-manager", label: "← Hub", shortLabel: "Hub", icon: Home },
        { href: "/transport-manager/audit", label: "Audit log", shortLabel: "Audit", icon: History },
        { href: "/transport-manager/trips", label: "Today's trips", shortLabel: "Trips", icon: Navigation },
        { href: "/transport-manager/security", label: "Security", shortLabel: "Security", icon: ShieldAlert },
      ],
    },
  };

  // 2. Determine active sub-portal navigation based on pathname (empty on hub root to avoid duplicating card access)
  let currentNavLinks: any[] = [];
  let currentTitle = "Transport manager";
  let currentSubtitle = "Fleet and bus operations";

  if (pathname.startsWith("/transport-manager/scan")) {
    currentNavLinks = subPortals.scan.items;
    currentTitle = subPortals.scan.title;
    currentSubtitle = subPortals.scan.subtitle;
  } else if (pathname.startsWith("/transport-manager/live")) {
    currentNavLinks = subPortals.live.items;
    currentTitle = subPortals.live.title;
    currentSubtitle = subPortals.live.subtitle;
  } else if (pathname.startsWith("/transport-manager/buses")) {
    currentNavLinks = subPortals.buses.items;
    currentTitle = subPortals.buses.title;
    currentSubtitle = subPortals.buses.subtitle;
  } else if (pathname.startsWith("/transport-manager/security") || pathname.startsWith("/transport-manager/face-metrics")) {
    currentNavLinks = subPortals.security.items;
    currentTitle = subPortals.security.title;
    currentSubtitle = subPortals.security.subtitle;
  } else if (pathname.startsWith("/transport-manager/trips") || pathname.startsWith("/transport-manager/flowchart")) {
    currentNavLinks = subPortals.trips.items;
    currentTitle = subPortals.trips.title;
    currentSubtitle = subPortals.trips.subtitle;
  } else if (pathname.startsWith("/transport-manager/drivers") || pathname.startsWith("/transport-manager/crew") || pathname.startsWith("/transport-manager/bus-routes") || pathname.startsWith("/transport-manager/teachers")) {
    currentNavLinks = subPortals.drivers.items;
    currentTitle = subPortals.drivers.title;
    currentSubtitle = subPortals.drivers.subtitle;
  } else if (pathname.startsWith("/transport-manager/demand")) {
    currentNavLinks = subPortals.demand.items;
    currentTitle = subPortals.demand.title;
    currentSubtitle = subPortals.demand.subtitle;
  } else if (pathname.startsWith("/transport-manager/audit")) {
    currentNavLinks = subPortals.audit.items;
    currentTitle = subPortals.audit.title;
    currentSubtitle = subPortals.audit.subtitle;
  } else if (pathname.startsWith("/transport-manager/combine-buses")) {
    currentNavLinks = subPortals.combine.items;
    currentTitle = subPortals.combine.title;
    currentSubtitle = subPortals.combine.subtitle;
  }

  const isHubRoot = pathname === "/transport-manager";

  return (
    <div className={`min-h-[100dvh] bg-background text-foreground flex flex-col ${isHubRoot ? "pb-6" : "pb-[calc(env(safe-area-inset-bottom)+5rem)] md:pb-6"} overflow-x-clip`}>
      <SecurityThreatAlertBanner />
      <UnifiedAppHeader
        role="transport_manager"
        portalTitle={currentTitle}
        portalSubtitle={currentSubtitle}
        navLinks={currentNavLinks}
        mobilePrimaryAction={{
          label: "Transport admin",
          href: "/transport-admin",
          subtitle: "Switch to transport admin (if allowed)",
          icon: Home,
        }}
      />

      <main id="main" className="flex-1 w-full min-w-0 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6">
        {children}
      </main>

      {!isHubRoot && <MobileBottomNav navItems={currentNavLinks} />}
    </div>
  );
}


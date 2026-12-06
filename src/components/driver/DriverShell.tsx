"use client";
import React from "react";
import { BusFront, CircleHelp, MapPin } from "lucide-react";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { MobileBottomNav } from "@/components/common/MobileBottomNav";

/** Bottom nav of the driver portal (Drive console and its sub pages). */
export const DRIVER_NAV_ITEMS = [
  { id: "hud", href: "/driver", label: "Drive", icon: BusFront, highlight: true },
  { id: "settings", href: "/driver/settings", label: "Settings", icon: MapPin },
  { id: "help", href: "/driver/help", label: "How it works", icon: CircleHelp },
];

/**
 * Header + bottom nav for driver pages that are not the console itself (the driver portal has no layout,
 * like /driver/settings, which gets its shell from SettingsView). Used by /driver/help.
 */
export function DriverShell({ subtitle, children }: { subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="min-h-[100dvh] w-full overflow-x-clip bg-background text-foreground pb-28 md:pb-12">
      <UnifiedAppHeader role="driver" portalTitle="Driver" portalSubtitle={subtitle} />
      <main id="main" className="min-w-0">
        {children}
      </main>
      <MobileBottomNav navItems={DRIVER_NAV_ITEMS as any} />
    </div>
  );
}

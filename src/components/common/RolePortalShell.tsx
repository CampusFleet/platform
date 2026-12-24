"use client";
import React from "react";
import { usePathname } from "next/navigation";
import { UnifiedAppHeader, type NavLinkItem } from "@/components/common/UnifiedAppHeader";
import type { UserRole } from "@/lib/types";

/** Header + page area for the smaller portals (transport engineer, developer). Mobile first, dvh. */
export function RolePortalShell({
  role,
  title,
  subtitle,
  navLinks,
  hubHref,
  children,
}: {
  role: UserRole;
  title: string;
  subtitle: string;
  navLinks?: NavLinkItem[];
  /** The hub page: its cards already link everywhere, so the navbar shows no links there. */
  hubHref?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const links = hubHref && pathname === hubHref ? [] : navLinks;
  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col pb-6 overflow-x-clip">
      <UnifiedAppHeader role={role} portalTitle={title} portalSubtitle={subtitle} navLinks={links} />
      <main id="main" className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 pt-4 min-w-0">
        {children}
      </main>
    </div>
  );
}

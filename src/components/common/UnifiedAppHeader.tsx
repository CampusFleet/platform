"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { replaceLocation } from "@/lib/client/auth-navigation";
import { NotificationBell } from "@/components/common/NotificationBell";
import { inboxAudienceForPortal } from "@/lib/notifications/audience";
import { store } from "@/lib/client-store";
import { UserRole } from "@/lib/types";
import { useTheme } from "./ThemeProvider";
import { usePWAInstall } from "@/lib/usePWAInstall";
import { InstallAppModal } from "./InstallAppModal";
import { IconButton, cn } from "@/components/ui";
import { AppsMenu, type ServiceAction } from "./header/AppsMenu";
import { helpHrefFor } from "@/lib/guides/help-href";
import { homeForRoleName } from "@/lib/security/roles";
import { ProfileMenu } from "./header/ProfileMenu";
import { NavDrawer } from "./header/NavDrawer";
import { useStudentNav } from "./StudentNavContext";
import { Avatar } from "./header/Avatar";
import { focusRing } from "./header/menu-styles";
import {
  BusFront,
  LayoutGrid,
  Sun,
  Moon,
  Menu,
  GraduationCap,
  BookOpen,
  LayoutDashboard,
  Building2,
  Navigation,
  FileCheck2,
  Crown,
  Wrench,
  Bug,
  Siren,
} from "lucide-react";

export interface NavLinkItem {
  href: string;
  label: string;
  icon?: any;
  requiresPayment?: boolean;
  isLocked?: boolean;
}

interface UnifiedAppHeaderProps {
  role?: UserRole;
  portalTitle?: string;
  portalSubtitle?: string;
  navLinks?: NavLinkItem[];
  showSOS?: boolean;
  onOpenSOS?: () => void;
  userPhotoUrl?: string | null;
  showInstall?: boolean;
  onOpenInstall?: () => void;
  customActions?: React.ReactNode;
  /** Extra actions shown in the "Transit services" menu (SOS is added from showSOS / onOpenSOS). */
  serviceActions?: ServiceAction[];
  mobilePrimaryAction?: {
    label: string;
    href: string;
    subtitle?: string;
    icon?: any;
  };
}

interface RolePortalOption {
  role: UserRole;
  label: string;
  shortLabel: string;
  path: string;
  icon: any;
  color: string;
  gradient: string;
  description: string;
}

const ROLE_PORTALS: RolePortalOption[] = [
  {
    role: "student",
    label: "Student & Mobility Portal",
    shortLabel: "Student",
    path: "/portal",
    icon: GraduationCap,
    color: "text-brand-500",
    gradient: "bg-brand-600",
    description: "Seat bookings, live bus GPS tracking & digital QR pass",
  },
  {
    role: "teacher",
    label: "Teacher Attendance Desk",
    shortLabel: "Teacher",
    path: "/teacher",
    icon: BookOpen,
    color: "text-green-500",
    gradient: "bg-green-600",
    description: "Real-time today's student arrivals and class roster verification",
  },
  {
    role: "admin",
    label: "Admin Operations Center",
    shortLabel: "Admin Ops",
    path: "/admin",
    icon: LayoutDashboard,
    color: "text-yellow-500",
    gradient: "bg-yellow-600",
    description: "Fleet command, routes, crew scheduling & finance reports",
  },
  {
    role: "transport_admin",
    label: "Transport Admin Desk",
    shortLabel: "Transport Admin",
    path: "/transport-admin",
    icon: Building2,
    color: "text-brand-500",
    gradient: "bg-brand-600",
    description: "Fee approvals, student passes, staff accounts & workshop repairs",
  },
  {
    role: "transport_manager",
    label: "Transport Manager Console",
    shortLabel: "Transport Manager",
    path: "/transport-manager",
    icon: Navigation,
    color: "text-amber-500",
    gradient: "bg-amber-600",
    description: "Bus fleet, routes, stops, demand & combine buses (merges)",
  },
  {
    role: "driver",
    label: "Driver Telematics Console",
    shortLabel: "Driver HUD",
    path: "/driver",
    icon: BusFront,
    color: "text-green-500",
    gradient: "bg-green-600",
    description: "Live GPS broadcast, stop progression checklist & incident alerts",
  },
  {
    role: "conductor",
    label: "Conductor Manifest Console",
    shortLabel: "Conductor",
    path: "/conductor",
    icon: FileCheck2,
    color: "text-pink-500",
    gradient: "bg-pink-600",
    description: "High-speed optical QR boarding scanner & passenger radar",
  },
  {
    role: "super_admin",
    label: "Super Admin",
    shortLabel: "Super Admin",
    path: "/super-admin",
    icon: Crown,
    color: "text-brand-500",
    gradient: "bg-brand-600",
    description: "Campuses, inter-campus trips, routes and administrators across all campuses",
  },
  {
    role: "transport_engineer",
    label: "Transport Engineer",
    shortLabel: "Engineer",
    path: "/engineer",
    icon: Wrench,
    color: "text-brand-500",
    gradient: "bg-brand-600",
    description: "Cameras, RFID, ESP32, data sources and transit settings",
  },
  {
    role: "developer",
    label: "Developer",
    shortLabel: "Developer",
    path: "/developer",
    icon: Bug,
    color: "text-brand-500",
    gradient: "bg-brand-600",
    description: "Error inbox for every role, with the request that caused it",
  },
];

export function UnifiedAppHeader({
  role,
  portalTitle = "CampusFleet",
  portalSubtitle,
  navLinks,
  showSOS = false,
  onOpenSOS,
  showInstall = false,
  onOpenInstall,
  customActions,
  serviceActions = [],
  mobilePrimaryAction,
  userPhotoUrl,
}: UnifiedAppHeaderProps) {
  const pathname = usePathname();
  const walletEnabled = useStudentNav()?.walletEnabled ?? false;
  const { theme, setTheme } = useTheme();
  const { promptInstall, canInstallNative, isIOS, isAndroid } = usePWAInstall();

  const [mounted, setMounted] = useState(false);
  const [currentUser, setCurrentUser] = useState(store.getCurrentUser());
  const [students, setStudents] = useState(store.getStudents());

  // Dropdown, Drawer & Navigation Style states
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isAppsOpen, setIsAppsOpen] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [hasCopiedId, setHasCopiedId] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  const [navStyle, setNavStyle] = useState<"top" | "side">("top");

  const profileRef = useRef<HTMLDivElement>(null);
  const appsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
    const unsub = store.subscribe(() => {
      setCurrentUser(store.getCurrentUser());
      setStudents(store.getStudents());
    });

    const savedNav = localStorage.getItem("campusfleet_nav_style") as "top" | "side" | null;
    if (savedNav === "top" || savedNav === "side") {
      setNavStyle(savedNav);
    }

    const handleNavStyleChange = () => {
      const updated = localStorage.getItem("campusfleet_nav_style") as "top" | "side" | null;
      if (updated === "top" || updated === "side") {
        setNavStyle(updated);
      }
    };

    window.addEventListener("campusfleet_nav_style_changed", handleNavStyleChange);

    return () => {
      unsub();
      window.removeEventListener("campusfleet_nav_style_changed", handleNavStyleChange);
    };
  }, []);

  // Close menus on outside click
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setIsProfileOpen(false);
      }
      if (appsRef.current && !appsRef.current.contains(e.target as Node)) {
        setIsAppsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  // Escape closes an open menu and returns focus to its button
  useEffect(() => {
    if (!isProfileOpen && !isAppsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (isAppsOpen) {
        setIsAppsOpen(false);
        appsRef.current?.querySelector<HTMLElement>("button")?.focus();
      }
      if (isProfileOpen) {
        setIsProfileOpen(false);
        profileRef.current?.querySelector<HTMLElement>("button")?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isProfileOpen, isAppsOpen]);

  // Close all popups on route change
  useEffect(() => {
    setIsProfileOpen(false);
    setIsAppsOpen(false);
    setIsDrawerOpen(false);
  }, [pathname]);

  const portalViewRole = role || currentUser?.role || "student";
  const userAccountRole = currentUser?.role || portalViewRole;
  // Admin UI is driven by the server-issued role only (no email-based elevation in the client).
  const isActualAdmin = userAccountRole === "admin";

  // Active student identity matching
  const activeStudent = currentUser
    ? students.find(
        (s) =>
          (currentUser.studentId && s.id === currentUser.studentId) ||
          s.userId === currentUser.id ||
          s.email?.toLowerCase() === currentUser.email?.toLowerCase()
      ) || null
    : null;

  // Institutional College Student ID (e.g. 2361030 / studentIdCode) vs Internal DB Table ID
  const isStudent = portalViewRole === "student";
  const collegeStudentId =
    activeStudent?.studentIdCode ||
    (activeStudent as any)?.student_id_code ||
    (currentUser as any)?.studentIdCode ||
    (currentUser as any)?.student_id_code ||
    (currentUser?.studentId && !currentUser.studentId.startsWith("stud-") && !currentUser.studentId.startsWith("std_") ? currentUser.studentId : null) ||
    (activeStudent?.id && !activeStudent.id.startsWith("stud-") && !activeStudent.id.startsWith("std_") ? activeStudent.id : null) ||
    "Not set";

  const displayStaffId = currentUser?.id
    ? currentUser.id.startsWith("usr_")
      ? currentUser.id.replace("usr_", "").toUpperCase().slice(0, 8)
      : currentUser.id.toUpperCase().slice(0, 8)
    : "STAFF";

  const displayId = isStudent ? collegeStudentId : displayStaffId;

  const handleCopyId = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(displayId);
      setHasCopiedId(true);
      setTimeout(() => setHasCopiedId(false), 2000);
    }
  };

  const handleGetUpdate = async () => {
    setIsUpdating(true);
    try {
      if (typeof window !== "undefined" && "serviceWorker" in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        for (const reg of registrations) {
          await reg.update();
        }
      }
    } catch (err) {
      // Ignore update error
    }
    setTimeout(() => {
      window.location.reload();
    }, 400);
  };

  const handleInstallClick = async () => {
    setIsProfileOpen(false);
    if (onOpenInstall) {
      onOpenInstall();
      return;
    }
    const result = await promptInstall();
    if (result === "modal_needed") {
      setIsInstallModalOpen(true);
    }
  };

  const handleSignOut = async () => {
    await store.logout();
    setIsProfileOpen(false);
    setIsAppsOpen(false);
    setIsDrawerOpen(false);
    // replace(): Back after sign-out must not show the cached portal page.
    replaceLocation("/login");
  };

  const currentPortalConfig =
    ROLE_PORTALS.find((p) => p.role === portalViewRole) || ROLE_PORTALS[0];

  // Every portal has its own /settings page (one role, one portal).
  const getSettingsHref = () => `${homeForRoleName(portalViewRole)}/settings`;

  const effectivePhotoUrl = userPhotoUrl || activeStudent?.photoUrl || currentUser?.avatarUrl;

  const effectiveNavLinks =
    navLinks && navLinks.length > 0
      ? navLinks
      : portalViewRole === "teacher"
      ? [
          { href: "/teacher", label: "Class Attendance" },
          { href: "/teacher?tab=my_commute", label: "My Commute" },
          { href: "/teacher/settings", label: "Settings" },
        ]
      : portalViewRole === "student"
      ? [
          { href: "/portal", label: "My Commute" },
          { href: "/portal/qr", label: "QR Connect" },
          { href: "/portal/radar", label: "Radar" },
          { href: "/chat", label: "Chat" },
          { href: "/portal/payments", label: "Pass & Fees" },
          ...(walletEnabled ? [{ href: "/portal/wallet", label: "Wallet" }] : []),
          { href: "/portal/settings", label: "Settings" },
        ]
      : [];

  const displayName = currentUser?.fullName || currentUser?.email || "";
  const shownId = currentUser ? (displayId === "Not set" ? null : displayId) : null;
  const departmentLine = activeStudent?.department
    ? `${activeStudent.department}${activeStudent.semester ? ` · Sem ${activeStudent.semester}` : ""}`
    : null;

  const isLinkActive = (href: string) =>
    pathname === href || (href !== "/portal" && href !== "/" && pathname.startsWith(href));

  return (
    <>
      {/* Sticky app bar. The only place (with the bottom nav) that uses blur. */}
      <header className="sticky top-0 z-40 w-full pt-[env(safe-area-inset-top)] bg-card/85 backdrop-blur-md border-b border-border">
        {/* First focusable element on every page: jumps past the header to <main id="main">. */}
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-[calc(env(safe-area-inset-top)+0.5rem)] focus:z-[60] focus:inline-flex focus:items-center focus:h-11 focus:px-4 focus:rounded-xl focus:bg-primary focus:text-primary-foreground focus:text-sm focus:font-semibold focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background"
        >
          Skip to content
        </a>

        <div className="relative max-w-7xl mx-auto px-2 sm:px-6 lg:px-8 h-14 lg:h-16 flex items-center justify-between gap-2">
          {/* Left: optional drawer button and brand */}
          <div className="flex items-center gap-1 sm:gap-2 min-w-0">
            {navStyle === "side" && (
              <IconButton
                label="Open navigation menu"
                onClick={() => setIsDrawerOpen(true)}
                aria-expanded={isDrawerOpen}
                icon={<Menu className="w-5 h-5" />}
              />
            )}

            <Link
              href={currentPortalConfig.path}
              className={cn("flex items-center gap-2 min-w-0 min-h-11 px-1 rounded-xl", focusRing)}
              aria-label={`CampusFleet ${currentPortalConfig.shortLabel} home`}
            >
              <span aria-hidden className="w-9 h-9 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                <BusFront className="w-5 h-5" />
              </span>
              <span className="text-base sm:text-lg font-bold text-foreground truncate">
                Campus<span className="text-primary">Fleet</span>
              </span>
              <span className="hidden sm:inline-flex items-center h-6 px-2 rounded-full border border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-950/60 text-xs font-medium text-brand-700 dark:text-brand-300 whitespace-nowrap">
                {currentPortalConfig.shortLabel}
              </span>
            </Link>
          </div>

          {/* Centre: desktop links */}
          {effectiveNavLinks && effectiveNavLinks.length > 0 && (
            <nav aria-label="Main" className="hidden lg:flex items-center justify-center flex-1 min-w-0 px-4">
              <ul className="flex items-center gap-1">
                {effectiveNavLinks.map((link) => {
                  const active = isLinkActive(link.href);
                  return (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "inline-flex items-center h-10 px-3 rounded-xl text-sm transition-colors",
                          focusRing,
                          active
                            ? "bg-brand-50 dark:bg-brand-950/60 text-primary font-semibold"
                            : "text-muted-foreground hover:text-foreground hover:bg-subtle font-medium"
                        )}
                      >
                        {link.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          )}

          {/* Right: apps, notifications, theme, account */}
          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            {customActions}
            <div className="sm:relative" ref={appsRef}>
              <IconButton
                label="Transit services"
                onClick={() => {
                  setIsAppsOpen(!isAppsOpen);
                  setIsProfileOpen(false);
                }}
                aria-expanded={isAppsOpen}
                aria-controls="header-apps-menu"
                className={cn(isAppsOpen && "bg-subtle text-primary")}
                icon={<LayoutGrid className="w-5 h-5" />}
              />
              {isAppsOpen && (
                <AppsMenu
                  id="header-apps-menu"
                  userAccountRole={userAccountRole}
                  isActualAdmin={isActualAdmin}
                  actions={[
                    ...(showSOS && onOpenSOS
                      ? [{ id: "sos", label: "SOS", hint: "Get emergency help", icon: Siren, onClick: onOpenSOS, tone: "danger" as const }]
                      : []),
                    ...serviceActions,
                  ]}
                  onNavigate={() => setIsAppsOpen(false)}
                />
              )}
            </div>

            {currentUser && <NotificationBell audience={inboxAudienceForPortal(portalViewRole)} />}

            <IconButton
              label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              icon={theme === "dark" ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            />

            <div className="sm:relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => {
                  setIsProfileOpen(!isProfileOpen);
                  setIsAppsOpen(false);
                }}
                aria-expanded={isProfileOpen}
                aria-controls="header-profile-menu"
                aria-label="Account menu"
                title="Account menu"
                className={cn("w-11 h-11 rounded-full inline-flex items-center justify-center", focusRing)}
              >
                <Avatar photoUrl={effectivePhotoUrl} name={currentUser?.fullName} className="w-9 h-9" />
              </button>

              {isProfileOpen && (
                <ProfileMenu
                  id="header-profile-menu"
                  name={displayName}
                  photoUrl={effectivePhotoUrl}
                  idLabel={isStudent ? "Student ID" : "Staff ID"}
                  idValue={shownId}
                  copyLabel={isStudent ? "Copy student ID" : "Copy account ID"}
                  hasCopiedId={hasCopiedId}
                  onCopyId={handleCopyId}
                  departmentLine={departmentLine}
                  settingsHref={getSettingsHref()}
                  helpHref={helpHrefFor(portalViewRole)}
                  isUpdating={isUpdating}
                  onNavigate={() => setIsProfileOpen(false)}
                  onInstall={handleInstallClick}
                  onUpdate={handleGetUpdate}
                  onSignOut={handleSignOut}
                />
              )}
            </div>
          </div>
        </div>
      </header>

      <NavDrawer open={isDrawerOpen} onClose={() => setIsDrawerOpen(false)} settingsHref={getSettingsHref()} pathname={pathname} walletEnabled={walletEnabled} />

      {isInstallModalOpen && (
        <InstallAppModal
          isOpen={isInstallModalOpen}
          onClose={() => setIsInstallModalOpen(false)}
          canInstallNative={canInstallNative}
          onPromptInstall={promptInstall}
          isIOS={isIOS}
          isAndroid={isAndroid}
        />
      )}
    </>
  );
}

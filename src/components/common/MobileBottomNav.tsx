"use client";

import { useStudentNav } from "@/components/common/StudentNavContext";
import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { store } from "@/lib/client-store";
import {
  CreditCard,
  Wallet,
  ListChecks,
  Settings as SettingsIcon,
  BusFront,
  QrCode,
  MessageSquare,
  MoreHorizontal,
  Home,
  Building2,
  Radio,
  Clock,
  Route,
  Navigation,
  BookOpen,
  LayoutGrid,
  AlertTriangle,
  Users,
  Wrench,
  GitMerge,
  Compass,
  FileBarChart,
  GraduationCap,
  FileText,
  ShieldCheck,
  ScanFace,
  ScanLine,
  CircleHelp,
} from "lucide-react";
import { useAttendancePolicy } from "@/lib/attendance";
import { Sheet, cn } from "@/components/ui";

export interface MobileBottomNavItem {
  id?: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  label: string;
  icon: any;
  highlight?: boolean;
  badge?: number | string;
}

export interface MobileBottomNavProps {
  isPaymentApproved?: boolean;
  /** Student's campus offers pay per trip: "Wallet" next to "Pass & Fees". Pages outside the portal layout
   *  (chat) leave it out and it comes from StudentNavProvider. */
  walletEnabled?: boolean;
  navItems?: MobileBottomNavItem[];
  unreadCount?: number;
  onOpenSettings?: () => void;
  role?: string;
}

/**
 * Common, unified CampusFleet mobile navigation bar.
 * Adheres to modern mobile web navigation standards:
 * 1. Single source of truth for mobile bottom navigation across all portals.
 * 2. Role-aware default destinations with first-class Chat integration.
 * 3. 5-slot maximum thumb-zone dock; with more items, 4 are shown plus a "More" sheet.
 * 4. Reactive store synchronization and active pathname tracking.
 */
export function MobileBottomNav({
  isPaymentApproved = true,
  walletEnabled: walletProp,
  navItems,
  unreadCount = 0,
  onOpenSettings,
  role: propRole,
}: MobileBottomNavProps) {
  const pathname = usePathname();
  const studentNav = useStudentNav();
  const walletEnabled = walletProp ?? studentNav?.walletEnabled ?? false;
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState(store.getCurrentUser());
  const { rules: policyRules, locks: policyLocks } = useAttendancePolicy();

  useEffect(() => {
    const unsub = store.subscribe(() => {
      setCurrentUser(store.getCurrentUser());
    });
    return unsub;
  }, []);

  // Close overflow sheet upon route navigation
  useEffect(() => {
    setIsMoreOpen(false);
  }, [pathname]);

  // Hide on onboarding to avoid navigation dock overlap
  if (pathname?.startsWith("/portal/onboarding")) {
    return null;
  }

  const effectiveRole =
    propRole ||
    currentUser?.role ||
    (pathname.startsWith("/admin")
      ? "admin"
      : pathname.startsWith("/transport-admin")
      ? "transport_admin"
      : pathname.startsWith("/transport-manager")
      ? "transport_manager"
      : pathname.startsWith("/conductor")
      ? "conductor"
      : pathname.startsWith("/driver")
      ? "driver"
      : pathname.startsWith("/teacher")
      ? "teacher"
      : "student");

  // Determine standard role-based destinations if custom navItems are not provided
  const getRoleNavItems = (): MobileBottomNavItem[] => {
    switch (effectiveRole) {
      case "teacher":
        return [
          {
            id: "attendance",
            href: "/teacher",
            label: "Attendance",
            icon: BookOpen,
            highlight: true,
          },
          {
            id: "commute",
            href: "/teacher?tab=my_commute",
            label: "My Commute",
            icon: BusFront,
          },
          {
            id: "chat",
            href: "/chat",
            label: "Chat",
            icon: MessageSquare,
            badge: unreadCount > 0 ? unreadCount : undefined,
          },
          {
            id: "settings",
            href: "/teacher/settings",
            label: "Settings",
            icon: SettingsIcon,
            onClick: onOpenSettings,
          },
          {
            id: "help",
            href: "/teacher/help",
            label: "How it works",
            icon: CircleHelp,
          },
        ];

      case "driver":
        return [
          {
            id: "hud",
            href: "/driver",
            label: "Driver HUD",
            icon: BusFront,
            highlight: true,
          },
          {
            id: "inspection",
            href: "/driver",
            label: "Checklist",
            icon: ShieldCheck,
          },
          {
            id: "chat",
            href: "/chat",
            label: "Chat",
            icon: MessageSquare,
            badge: unreadCount > 0 ? unreadCount : undefined,
          },
          {
            id: "settings",
            href: "/driver/settings",
            label: "Settings",
            icon: SettingsIcon,
            onClick: onOpenSettings,
          },
          {
            id: "help",
            href: "/driver/help",
            label: "How it works",
            icon: CircleHelp,
          },
        ];

      case "conductor":
        return [
          {
            id: "hub",
            href: "/conductor",
            label: "Conductor",
            icon: Home,
            highlight: true,
          },
          {
            id: "manifest",
            href: "/conductor/manifest",
            label: "Manifest",
            icon: FileText,
          },
          {
            id: "scanner",
            href: "/conductor/scanner",
            label: policyRules.conductorScannerRole === "PRIMARY" ? "Scanner" : "Backup Scan",
            icon: QrCode,
          },
          {
            id: "seatMap",
            href: "/conductor/seat-map",
            label: "Seat Map",
            icon: LayoutGrid,
          },
          {
            id: "lateRequests",
            href: "/conductor/late-requests",
            label: "Late SOS",
            icon: AlertTriangle,
          },
          {
            id: "audit",
            href: "/conductor/audit",
            label: "Audit",
            icon: ShieldCheck,
          },
          ...(policyRules.isConductorBusQrActive
            ? [
                {
                  id: "busQr",
                  href: "/conductor/bus-qr",
                  label: "Bus QR",
                  icon: QrCode,
                },
              ]
            : []),
          {
            id: "chat",
            href: "/chat",
            label: "Chat",
            icon: MessageSquare,
            badge: unreadCount > 0 ? unreadCount : undefined,
          },
          {
            id: "settings",
            href: "/conductor/settings",
            label: "Settings",
            icon: SettingsIcon,
            onClick: onOpenSettings,
          },
          {
            id: "help",
            href: "/conductor/help",
            label: "How it works",
            icon: CircleHelp,
          },
        ];

      case "transport_admin":
        return [
          {
            id: "desk",
            href: "/transport-admin",
            label: "Admin Desk",
            icon: Home,
            highlight: true,
          },
          {
            id: "buses",
            href: "/transport-admin/buses",
            label: "Fleet Buses",
            icon: BusFront,
          },
          {
            id: "routes",
            href: "/transport-admin/routes",
            label: "Routes",
            icon: Route,
          },
          {
            id: "shifts",
            href: "/transport-admin/shifts",
            label: "Shifts",
            icon: Clock,
          },
          {
            id: "trips",
            href: "/transport-admin/trips",
            label: "Dispatches",
            icon: Navigation,
          },
          {
            id: "rfid",
            href: "/transport-admin/rfid",
            label: "RFID & IoT",
            icon: Radio,
          },
          {
            id: "chat",
            href: "/chat",
            label: "Chat",
            icon: MessageSquare,
            badge: unreadCount > 0 ? unreadCount : undefined,
          },
          {
            id: "payments",
            href: "/transport-admin/payments",
            label: "Fee Approvals",
            icon: CreditCard,
          },
          {
            id: "students",
            href: "/transport-admin/academics/students",
            label: "Student Roster",
            icon: GraduationCap,
          },
          {
            id: "reports",
            href: "/transport-admin/system/reports",
            label: "Reports",
            icon: FileBarChart,
          },
          {
            id: "settings",
            href: "/transport-admin/settings",
            label: "Settings",
            icon: SettingsIcon,
            onClick: onOpenSettings,
          },
          {
            id: "help",
            href: "/transport-admin/help",
            label: "How it works",
            icon: CircleHelp,
          },
        ];

      case "transport_manager":
        return [
          {
            id: "hub",
            href: "/transport-manager",
            label: "Manager Hub",
            icon: Home,
            highlight: true,
          },
          {
            id: "trips",
            href: "/transport-manager/trips",
            label: "Dispatches",
            icon: Navigation,
          },
          {
            id: "combine",
            href: "/transport-manager/combine-buses",
            label: "Combine",
            icon: GitMerge,
          },
          {
            id: "chat",
            href: "/chat",
            label: "Chat",
            icon: MessageSquare,
            badge: unreadCount > 0 ? unreadCount : undefined,
          },
          {
            id: "adminDesk",
            href: "/transport-admin",
            label: "Transport Admin Desk",
            icon: Building2,
          },
          {
            id: "settings",
            href: "/transport-manager/settings",
            label: "Settings",
            icon: SettingsIcon,
            onClick: onOpenSettings,
          },
          {
            id: "help",
            href: "/transport-manager/help",
            label: "How it works",
            icon: CircleHelp,
          },
        ];

      case "admin":
        return [
          {
            id: "hub",
            href: "/admin",
            label: "Admin Hub",
            icon: Home,
            highlight: true,
          },
          {
            id: "workshop",
            href: "/admin/maintenance",
            label: "Workshop",
            icon: Wrench,
          },
          {
            id: "accounts",
            href: "/admin/users",
            label: "Accounts",
            icon: Users,
          },
          {
            id: "campuses",
            href: "/admin/campuses",
            label: "Campuses",
            icon: Building2,
          },
          {
            id: "transportAdmin",
            href: "/transport-admin",
            label: "Admin Desk",
            icon: ShieldCheck,
          },
          {
            id: "fleetOps",
            href: "/transport-manager",
            label: "Fleet Ops",
            icon: Compass,
          },
          {
            id: "chat",
            href: "/chat",
            label: "Chat",
            icon: MessageSquare,
            badge: unreadCount > 0 ? unreadCount : undefined,
          },
          {
            id: "settings",
            href: "/admin/settings",
            label: "Settings",
            icon: SettingsIcon,
            onClick: onOpenSettings,
          },
          {
            id: "help",
            href: "/admin/help",
            label: "How it works",
            icon: CircleHelp,
          },
        ];

      case "student":
      default:
        if (!isPaymentApproved) {
          return [
            {
              id: "payments",
              href: "/portal/plan",
              label: "Choose a plan",
              icon: ListChecks,
            },
            {
              id: "chat",
              href: "/chat",
              label: "Chat",
              icon: MessageSquare,
              badge: unreadCount > 0 ? unreadCount : undefined,
            },
          ];
        }
        return [
          {
            id: "commute",
            href: "/portal",
            label: "My Commute",
            icon: BusFront,
            highlight: true,
          },
          {
            id: "qr",
            href: "/portal/qr",
            label: "Boarding",
            icon: policyLocks.staticQr ? ScanLine : policyLocks.faceId ? ScanFace : policyLocks.rfid ? Radio : QrCode,
          },
          {
            id: "radar",
            href: "/portal/radar",
            label: "Radar",
            icon: Radio,
          },
          {
            id: "chat",
            href: "/chat",
            label: "Chat",
            icon: MessageSquare,
            badge: unreadCount > 0 ? unreadCount : undefined,
          },
          { id: "payments", href: "/portal/payments", label: "Pass & Fees", icon: CreditCard },
          ...(walletEnabled ? [{ id: "wallet", href: "/portal/wallet", label: "Wallet", icon: Wallet }] : []),
          {
            id: "settings",
            href: "/portal/settings",
            label: "Settings",
            icon: SettingsIcon,
            onClick: onOpenSettings,
          },
          {
            id: "help",
            href: "/portal/help",
            label: "How it works",
            icon: CircleHelp,
          },
        ];
    }
  };

  const rawItems = (navItems && navItems.length > 0) ? navItems : getRoleNavItems();

  // design.md (Hick's law): at most 5 slots in the dock. With more than 5 items, 4 are shown and the 5th slot is "More".
  const MAX_SLOTS = 5;
  const isOverflowing = rawItems.length > MAX_SLOTS;
  const itemsToRender = isOverflowing ? rawItems.slice(0, MAX_SLOTS - 1) : rawItems;
  const overflowItems = isOverflowing ? rawItems.slice(MAX_SLOTS - 1) : [];

  const isItemActive = (item: MobileBottomNavItem) => {
    if (item.active !== undefined) return item.active;
    if (!item.href) return false;
    if (item.href === "/" || item.href === "/portal") {
      return pathname === "/" || pathname === "/portal";
    }
    return pathname === item.href || (item.href !== "/" && pathname.startsWith(item.href) && item.href !== "/portal");
  };
  const overflowActive = overflowItems.some(isItemActive);

  const slotClass = cn(
    "group flex-1 min-w-0 h-16 flex flex-col items-center justify-center gap-1 px-0.5 rounded-xl transition-colors",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
  );

  /** Icon inside a pill: filled when active (shape + colour, not colour alone), plus a bolder label. */
  const slotContent = ({ icon: Icon, label, active, badge }: { icon: any; label: string; active: boolean; badge?: number | string }) => (
    <>
      <span
        aria-hidden
        className={cn(
          "relative inline-flex items-center justify-center w-14 h-8 rounded-full transition-colors",
          active ? "bg-brand-100 dark:bg-brand-900/70 text-primary" : "text-muted-foreground group-hover:bg-subtle group-hover:text-foreground"
        )}
      >
        <Icon className="w-5 h-5" />
        {Boolean(badge) && (
          <span className="absolute -top-1 right-1.5 min-w-5 h-5 px-1 rounded-full bg-danger text-white dark:text-black text-xs font-bold leading-5 text-center tabular-nums">
            {typeof badge === "number" && badge > 9 ? "9+" : badge}
          </span>
        )}
      </span>
      <span className={cn("text-xs truncate max-w-full", active ? "font-semibold text-foreground" : "font-medium text-muted-foreground")}>
        {label}
      </span>
      {Boolean(badge) && <span className="sr-only">, {badge} unread</span>}
    </>
  );

  return (
    <>
      <nav
        aria-label="Main"
        data-bottom-nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-card/85 backdrop-blur-md border-t border-border pb-[env(safe-area-inset-bottom)] select-none"
      >
        <ul className="max-w-md mx-auto flex items-stretch gap-1 px-1">
          {itemsToRender.map((item, idx) => {
            const isActive = isItemActive(item);

            if (!isPaymentApproved && item.href === "/portal/plan") {
              const Icon = item.icon;
              return (
                <li key={item.href || idx} className="flex-[2] min-w-0 flex items-center py-2">
                  <Link
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className="w-full h-12 inline-flex items-center justify-center gap-2 px-3 rounded-xl bg-primary text-primary-foreground text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  >
                    <Icon aria-hidden className="w-5 h-5 shrink-0" />
                    <span className="truncate">Choose how to pay</span>
                  </Link>
                </li>
              );
            }

            const content = slotContent({ icon: item.icon, label: item.label, active: isActive, badge: item.badge });

            return (
              <li key={item.id || item.href || idx} className="flex-1 min-w-0 flex">
                {item.onClick ? (
                  <button type="button" onClick={item.onClick} aria-current={isActive ? "page" : undefined} className={slotClass}>
                    {content}
                  </button>
                ) : (
                  <Link href={item.href || "#"} aria-current={isActive ? "page" : undefined} className={slotClass}>
                    {content}
                  </Link>
                )}
              </li>
            );
          })}

          {isOverflowing && (
            <li className="flex-1 min-w-0 flex">
              <button
                type="button"
                onClick={() => setIsMoreOpen(true)}
                aria-haspopup="dialog"
                aria-expanded={isMoreOpen}
                className={slotClass}
              >
                {slotContent({ icon: MoreHorizontal, label: "More", active: isMoreOpen || overflowActive })}
              </button>
            </li>
          )}
        </ul>
      </nav>

      <Sheet open={isMoreOpen} onClose={() => setIsMoreOpen(false)} title="More">
        <ul className="-mx-2 space-y-1">
          {overflowItems.map((item, idx) => {
            const Icon = item.icon;
            const active = isItemActive(item);
            const rowClass = cn(
              "w-full flex items-center gap-3 min-h-12 px-3 rounded-xl text-left text-sm transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-brand-50 dark:bg-brand-950/60 text-primary font-semibold" : "text-foreground font-medium hover:bg-subtle"
            );
            const inner = (
              <>
                <span aria-hidden className={cn("w-9 h-9 rounded-xl flex items-center justify-center shrink-0", active ? "bg-brand-100 dark:bg-brand-900/70" : "bg-subtle")}>
                  <Icon className={cn("w-5 h-5", active ? "text-primary" : "text-muted-foreground")} />
                </span>
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {Boolean(item.badge) && (
                  <span className="min-w-5 h-5 px-1 rounded-full bg-danger text-white dark:text-black text-xs font-bold leading-5 text-center tabular-nums">
                    {item.badge}
                    <span className="sr-only"> unread</span>
                  </span>
                )}
              </>
            );
            return (
              <li key={item.id || item.href || idx}>
                {item.onClick ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreOpen(false);
                      item.onClick!();
                    }}
                    aria-current={active ? "page" : undefined}
                    className={rowClass}
                  >
                    {inner}
                  </button>
                ) : (
                  <Link href={item.href || "#"} onClick={() => setIsMoreOpen(false)} aria-current={active ? "page" : undefined} className={rowClass}>
                    {inner}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </Sheet>
    </>
  );
}

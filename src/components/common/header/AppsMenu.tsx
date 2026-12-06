"use client";

import React from "react";
import Link from "next/link";
import {
  Banknote,
  BookOpen,
  BusFront,
  Building2,
  CreditCard,
  FileCheck2,
  LayoutDashboard,
  MessageSquare,
  Navigation,
  QrCode,
  Radio,
} from "lucide-react";
import { cn } from "@/components/ui";
import { focusRing, menuIcon, menuPanel, menuRow } from "./menu-styles";

/** Student destinations shown as tiles in the apps menu. Same routes as before the redesign. */
const SERVICE_TILES = [
  { href: "/portal", label: "My Commute", hint: "Live GPS tracking", icon: BusFront },
  { href: "/portal/qr", label: "QR Pass", hint: "Boarding pass", icon: QrCode },
  { href: "/portal/radar", label: "Radar", hint: "Live corridor", icon: Radio },
  { href: "/chat", label: "Messages", hint: "Live channels", icon: MessageSquare },
  { href: "/portal/payments", label: "Pass & Fees", hint: "Subscription fee", icon: CreditCard },
];

export function AppsMenu({
  id,
  userAccountRole,
  isActualAdmin,
  onNavigate,
}: {
  id: string;
  userAccountRole: string;
  isActualAdmin: boolean;
  onNavigate: () => void;
}) {
  const isStaff =
    isActualAdmin ||
    userAccountRole === "transport_admin" ||
    userAccountRole === "transport_manager" ||
    userAccountRole === "teacher" ||
    userAccountRole === "driver" ||
    userAccountRole === "conductor";

  const consoles: { href: string; label: string; icon: React.ComponentType<{ className?: string }>; show: boolean }[] = [
    { href: "/admin", label: "Master Admin Console", icon: LayoutDashboard, show: isActualAdmin },
    { href: "/admin/salary", label: "Staff Payroll & Salaries", icon: Banknote, show: isActualAdmin || userAccountRole === "transport_admin" },
    { href: "/transport-admin", label: "Transport Admin Desk", icon: Building2, show: isActualAdmin || userAccountRole === "transport_admin" },
    { href: "/transport-manager", label: "Transport Manager Hub", icon: Navigation, show: isActualAdmin || userAccountRole === "transport_manager" },
    { href: "/teacher", label: "Teacher Attendance Desk", icon: BookOpen, show: userAccountRole === "teacher" },
    { href: "/driver", label: "Driver Telematics HUD", icon: BusFront, show: userAccountRole === "driver" || isActualAdmin },
    { href: "/conductor", label: "Conductor Manifest Console", icon: FileCheck2, show: userAccountRole === "conductor" || isActualAdmin },
  ];

  return (
    <div id={id} className={cn(menuPanel, "w-80 max-w-[calc(100vw-1.5rem)] p-3 space-y-3 max-h-[calc(100dvh-5rem)] overflow-y-auto")}>
      <div className="px-1">
        <p className="text-sm font-semibold text-foreground">Transit services</p>
        <p className="text-xs text-muted-foreground">Quick links</p>
      </div>

      <ul className="grid grid-cols-2 gap-2">
        {SERVICE_TILES.map(({ href, label, hint, icon: Icon }) => (
          <li key={href} className="min-w-0">
            <Link
              href={href}
              onClick={onNavigate}
              className={cn(
                "flex flex-col items-start gap-1 p-3 min-h-11 rounded-xl border border-border hover:bg-subtle transition-colors",
                focusRing
              )}
            >
              <span aria-hidden className="w-9 h-9 rounded-xl bg-brand-50 dark:bg-brand-950/60 text-primary flex items-center justify-center">
                <Icon className="w-5 h-5" />
              </span>
              <span className="text-sm font-semibold text-foreground truncate max-w-full">{label}</span>
              <span className="text-xs text-muted-foreground truncate max-w-full">{hint}</span>
            </Link>
          </li>
        ))}
      </ul>

      {isStaff && (
        <div className="pt-3 border-t border-border">
          <p className="px-1 pb-1 text-xs font-medium text-muted-foreground">Staff consoles</p>
          <ul className="space-y-1">
            {consoles
              .filter((c) => c.show)
              .map(({ href, label, icon: Icon }) => (
                <li key={href}>
                  <Link href={href} onClick={onNavigate} className={menuRow}>
                    <Icon aria-hidden className={menuIcon} />
                    <span className="min-w-0 truncate">{label}</span>
                  </Link>
                </li>
              ))}
          </ul>
        </div>
      )}
    </div>
  );
}

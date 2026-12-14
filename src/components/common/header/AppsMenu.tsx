"use client";

import React from "react";
import Link from "next/link";
import { LayoutDashboard } from "lucide-react";
import { cn } from "@/components/ui";
import { focusRing, menuIcon, menuPanel, menuRow } from "./menu-styles";
import { homeForRoleName, isAppRole, ROLE_LABELS, type AppRole } from "@/lib/security/roles";

/** An action in "Transit services" (e.g. SOS, Call crew). Page links live in the bottom nav, not here. */
export interface ServiceAction {
  id: string;
  label: string;
  hint?: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick: () => void;
  /** danger = red tile (SOS). */
  tone?: "danger" | "default";
}

export function AppsMenu({
  id,
  userAccountRole,
  onNavigate,
  actions = [],
}: {
  id: string;
  userAccountRole: string;
  actions?: ServiceAction[];
  /** Kept for callers; the menu no longer differs for administrators. */
  isActualAdmin?: boolean;
  onNavigate: () => void;
}) {
  // One role, one portal: no quick links (the bottom nav has every page); only actions and the user's own portal.
  const isStudent = !isAppRole(userAccountRole) || userAccountRole === "student";
  const consoles = isStudent
    ? []
    : [{ href: homeForRoleName(userAccountRole), label: `${ROLE_LABELS[userAccountRole as AppRole]} portal`, icon: LayoutDashboard }];
  return (
    <div id={id} className={cn(menuPanel, "w-80 max-w-[calc(100vw-1.5rem)] p-3 space-y-3 max-h-[calc(100dvh-5rem)] overflow-y-auto")}>
      <div className="px-1">
        <p className="text-sm font-semibold text-foreground">Transit services</p>
      </div>
      {actions.length > 0 && (
        <ul className="grid grid-cols-2 gap-2">
          {actions.map(({ id: aid, label, hint, icon: Icon, onClick, tone }) => (
            <li key={aid} className="min-w-0">
              <button
                type="button"
                onClick={() => {
                  onNavigate();
                  onClick();
                }}
                className={cn(
                  "w-full flex flex-col items-start gap-1 p-3 min-h-11 rounded-xl border text-left transition-colors",
                  tone === "danger" ? "border-danger/40 bg-danger-soft hover:bg-danger-soft/70" : "border-border hover:bg-subtle",
                  focusRing
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "w-9 h-9 rounded-xl flex items-center justify-center",
                    tone === "danger" ? "bg-danger text-white" : "bg-brand-50 dark:bg-brand-950/60 text-primary"
                  )}
                >
                  <Icon className="w-5 h-5" />
                </span>
                <span className={cn("text-sm font-semibold truncate max-w-full", tone === "danger" ? "text-danger" : "text-foreground")}>{label}</span>
                {hint && <span className="text-xs text-muted-foreground truncate max-w-full">{hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {actions.length === 0 && consoles.length === 0 && <p className="px-1 text-sm text-muted-foreground">Your pages are in the menu at the bottom.</p>}
      {consoles.length > 0 && (
        <div className="pt-3 border-t border-border">
          <p className="px-1 pb-1 text-xs font-medium text-muted-foreground">Your portal</p>
          <ul className="space-y-1">
            {consoles.map(({ href, label, icon: Icon }) => (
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

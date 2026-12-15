"use client";

import React, { useEffect, useId, useRef } from "react";
import Link from "next/link";
import { BusFront, CreditCard, MessageSquare, QrCode, Radio, Settings as SettingsIcon, Wallet, X } from "lucide-react";
import { IconButton, cn } from "@/components/ui";
import { menuIcon, menuRow } from "./menu-styles";

const DRAWER_LINKS = [
  { href: "/portal", label: "My Commute", icon: BusFront },
  { href: "/portal/qr", label: "QR Connect", icon: QrCode },
  { href: "/portal/radar", label: "Radar", icon: Radio },
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/portal/payments", label: "Pass & Fees", icon: CreditCard },
];
const WALLET_LINK = { href: "/portal/wallet", label: "Wallet", icon: Wallet };

/** Side navigation (when "Side Nav" is chosen in Settings → Appearance). Modal dialog: Escape closes, Tab stays inside, focus returns. */
export function NavDrawer({
  open,
  onClose,
  settingsHref,
  pathname,
  walletEnabled = false,
}: {
  open: boolean;
  onClose: () => void;
  settingsHref: string;
  pathname: string;
  /** The campus offers pay per trip: "Wallet" next to "Pass & Fees". */
  walletEnabled?: boolean;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const returnTo = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !panel.current) return;
      const items = Array.from(panel.current.querySelectorAll<HTMLElement>("a[href],button:not([disabled])"));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>("a[href],button")?.focus());
    return () => {
      document.removeEventListener("keydown", onKey);
      returnTo?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const isActive = (href: string) => pathname === href || (href !== "/portal" && pathname.startsWith(href));

  return (
    <div className="fixed inset-0 z-50 flex">
      <div aria-hidden className="fixed inset-0 bg-black/50 animate-in fade-in duration-200" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-50 w-80 max-w-[85vw] h-full flex flex-col bg-card border-r border-border shadow-lg pt-[env(safe-area-inset-top)] animate-in slide-in-from-left duration-200"
      >
        <div className="flex items-center justify-between gap-2 px-4 h-14 border-b border-border">
          <div className="flex items-center gap-2 min-w-0">
            <span aria-hidden className="w-8 h-8 rounded-xl bg-primary text-primary-foreground flex items-center justify-center">
              <BusFront className="w-4 h-4" />
            </span>
            <h2 id={titleId} className="text-base font-bold text-foreground truncate">
              CampusFleet
            </h2>
          </div>
          <IconButton label="Close menu" onClick={onClose} icon={<X className="w-5 h-5" />} className="-mr-2" />
        </div>

        <nav aria-label="Main" className="flex-1 overflow-y-auto p-3">
          <p className="px-3 pb-2 text-xs font-medium text-muted-foreground">General transit</p>
          <ul className="space-y-1">
            {(walletEnabled ? [...DRAWER_LINKS, WALLET_LINK] : DRAWER_LINKS).map(({ href, label, icon: Icon }) => {
              const active = isActive(href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    onClick={onClose}
                    aria-current={active ? "page" : undefined}
                    className={cn(menuRow, active && "bg-brand-50 dark:bg-brand-950/60 text-primary font-semibold")}
                  >
                    <Icon aria-hidden className={cn(menuIcon, active && "text-primary")} />
                    <span>{label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="p-3 border-t border-border pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
          <Link href={settingsHref} onClick={onClose} className={cn(menuRow, "bg-subtle font-semibold")}>
            <SettingsIcon aria-hidden className={menuIcon} />
            <span>Settings</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

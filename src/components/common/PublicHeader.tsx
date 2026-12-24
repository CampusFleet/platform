import React from "react";
import Link from "next/link";
import { BusFront } from "lucide-react";
import { LinkButton, cn } from "@/components/ui";
import { ThemeToggle } from "@/components/common/ThemeToggle";
import { homeForRoleName } from "@/lib/security/roles";

export interface PublicHeaderProps {
  /** Signed-in account read on the server (`getSession()`), or null when signed out. */
  account?: { role: string } | null;
  /** Show "Sign in" / "Open my portal". Off on /login. */
  showAccountButton?: boolean;
  /** Width of the inner row, matching the page content (default `max-w-4xl`). */
  maxWidthClassName?: string;
  /** Extra classes for the logo link, e.g. `lg:invisible` on /login where the brand panel shows the logo. */
  logoClassName?: string;
  className?: string;
}

/**
 * Header of the public pages (/download, /login, /terms): logo, account button, theme toggle.
 * The account comes from the server so the button is right on first paint (no flicker).
 */
export function PublicHeader({
  account = null,
  showAccountButton = true,
  maxWidthClassName = "max-w-4xl",
  logoClassName,
  className,
}: PublicHeaderProps) {
  return (
    <header className={cn("sticky top-0 z-40 border-b border-border bg-card/85 backdrop-blur-md pt-[env(safe-area-inset-top)]", className)}>
      <div className={cn(maxWidthClassName, "mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2 min-w-0")}>
        <Link
          href="/"
          className={cn(
            "flex min-w-0 items-center gap-2 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            logoClassName
          )}
        >
          <span aria-hidden className="w-9 h-9 shrink-0 rounded-xl bg-primary flex items-center justify-center text-primary-foreground">
            <BusFront className="w-5 h-5" />
          </span>
          <span className="hidden min-[340px]:block truncate text-lg font-bold text-foreground">
            Campus<span className="text-primary">Fleet</span>
          </span>
          <span className="sr-only min-[340px]:hidden">CampusFleet home</span>
        </Link>
        <div className="flex items-center gap-2 shrink-0">
          {showAccountButton &&
            (account ? (
              <LinkButton href={homeForRoleName(account.role)} variant="secondary" size="md" className="shrink-0">
                Open my portal
              </LinkButton>
            ) : (
              <LinkButton href="/login" variant="secondary" size="md" className="shrink-0">
                Sign in
              </LinkButton>
            ))}
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

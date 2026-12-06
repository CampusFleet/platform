"use client";

import React from "react";
import Link from "next/link";
import { Check, CircleHelp, Copy, Download, LogOut, MessageSquare, RotateCw, Settings as SettingsIcon } from "lucide-react";
import { IconButton, cn } from "@/components/ui";
import { menuIcon, menuPanel, menuRow } from "./menu-styles";
import { Avatar } from "./Avatar";

/**
 * Account menu. Items are in the same order for every role (WCAG 3.2.6 consistent help):
 * How it works, Settings, Messages, Install app, Get latest update, Log out.
 */
export function ProfileMenu({
  id,
  name,
  photoUrl,
  idLabel,
  idValue,
  copyLabel,
  hasCopiedId,
  onCopyId,
  departmentLine,
  settingsHref,
  helpHref,
  isUpdating,
  onNavigate,
  onInstall,
  onUpdate,
  onSignOut,
}: {
  id: string;
  name: string;
  photoUrl?: string | null;
  idLabel: string;
  idValue: string | null;
  copyLabel: string;
  hasCopiedId: boolean;
  onCopyId: (e: React.MouseEvent) => void;
  departmentLine?: string | null;
  settingsHref: string;
  helpHref: string;
  isUpdating: boolean;
  onNavigate: () => void;
  onInstall: () => void;
  onUpdate: () => void;
  onSignOut: () => void;
}) {
  return (
    <div id={id} className={cn(menuPanel, "w-72 max-w-[calc(100vw-1.5rem)] p-3 space-y-3")}>
      <div className="flex items-center gap-3 px-1 min-w-0">
        <Avatar photoUrl={photoUrl} name={name} className="w-11 h-11" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground truncate">{name || "Not set"}</p>
          <div className="flex items-center gap-1 min-w-0">
            <span className="text-xs text-muted-foreground shrink-0">{idLabel}</span>
            <span className="text-xs font-mono font-semibold text-foreground truncate">{idValue ?? "Not set"}</span>
            {idValue && (
              <IconButton
                size="sm"
                label={hasCopiedId ? "Copied" : copyLabel}
                onClick={onCopyId}
                className="-my-1 text-muted-foreground"
                icon={hasCopiedId ? <Check className="w-4 h-4 text-success" /> : <Copy className="w-4 h-4" />}
              />
            )}
            <span className="sr-only" aria-live="polite">
              {hasCopiedId ? "Copied" : ""}
            </span>
          </div>
          {departmentLine && <p className="text-xs text-muted-foreground truncate">{departmentLine}</p>}
        </div>
      </div>

      <div className="h-px bg-border" />

      <ul className="space-y-1">
        <li>
          <Link href={helpHref} onClick={onNavigate} className={menuRow}>
            <CircleHelp aria-hidden className={menuIcon} />
            <span>How it works</span>
          </Link>
        </li>
        <li>
          <Link href={settingsHref} onClick={onNavigate} className={menuRow}>
            <SettingsIcon aria-hidden className={menuIcon} />
            <span>Settings</span>
          </Link>
        </li>
        <li>
          <Link href="/chat" onClick={onNavigate} className={menuRow}>
            <MessageSquare aria-hidden className={menuIcon} />
            <span>Messages</span>
          </Link>
        </li>
        <li>
          <button type="button" onClick={onInstall} className={menuRow}>
            <Download aria-hidden className={menuIcon} />
            <span>Install app</span>
          </button>
        </li>
        <li>
          <button type="button" onClick={onUpdate} disabled={isUpdating} aria-busy={isUpdating || undefined} className={menuRow}>
            <RotateCw aria-hidden className={cn(menuIcon, isUpdating && "animate-spin text-primary")} />
            <span>{isUpdating ? "Updating…" : "Get latest update"}</span>
          </button>
        </li>
        <li>
          <button type="button" onClick={onSignOut} className={cn(menuRow, "text-danger hover:bg-danger-soft")}>
            <LogOut aria-hidden className="w-5 h-5 shrink-0 text-danger" />
            <span>Log out</span>
          </button>
        </li>
      </ul>
    </div>
  );
}

"use client";

import React from "react";
import {
  User,
  Bell,
  MessageSquare,
  RefreshCw,
  ChevronRight,
} from "lucide-react";
import { getInitials } from "@/types/chat";
import { SettingsHeader } from "./SettingsHeader";

export type SettingsSection = "main" | "profile" | "notifications" | "templates";

interface ChatSettingsMainViewProps {
  fullName: string;
  about: string;
  onSelectSection: (section: SettingsSection) => void;
  onBack: () => void;
}

export function ChatSettingsMainView({
  fullName,
  about,
  onSelectSection,
  onBack,
}: ChatSettingsMainViewProps) {
  const initials = getInitials(fullName || "Your name");

  const handleRefreshApp = () => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  const items: { section?: SettingsSection; title: string; detail: string; Icon: typeof User; onClick?: () => void }[] = [
    { section: "profile", title: "Profile", detail: "Name and about", Icon: User },
    { section: "notifications", title: "Notifications", detail: "Alerts and sounds", Icon: Bell },
    { section: "templates", title: "Quick replies", detail: "Your saved messages", Icon: MessageSquare },
    { title: "Reload app", detail: "Fetch the latest version", Icon: RefreshCw, onClick: handleRefreshApp },
  ];

  return (
    <div className="flex flex-col h-full bg-card overflow-y-auto">
      <SettingsHeader title="Chat settings" onBack={onBack} backLabel="Back to chats" />

      <div className="p-4 space-y-3 max-w-md w-full">
        <button
          type="button"
          onClick={() => onSelectSection("profile")}
          className="w-full text-left p-4 rounded-2xl border border-border bg-card hover:bg-subtle transition-colors flex items-center justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex items-center gap-3 min-w-0">
            <span aria-hidden className="w-12 h-12 rounded-full bg-brand-100 dark:bg-brand-900 text-primary flex items-center justify-center font-bold text-base shrink-0">
              {initials}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-foreground truncate">{fullName || "Your name"}</span>
              <span className="block text-xs text-muted-foreground truncate mt-0.5">{about || "Hey there! I am using CampusFleet Chat."}</span>
            </span>
          </span>
          <ChevronRight aria-hidden className="w-4 h-4 text-muted-foreground shrink-0" />
        </button>

        <ul className="space-y-1 pt-1">
          {items.map((it) => (
            <li key={it.title}>
              <button
                type="button"
                onClick={it.onClick ?? (() => it.section && onSelectSection(it.section))}
                className="w-full text-left min-h-11 p-3 rounded-xl hover:bg-subtle transition-colors flex items-center justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span aria-hidden className="w-9 h-9 rounded-xl bg-subtle text-muted-foreground flex items-center justify-center shrink-0">
                    <it.Icon className="w-4 h-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-foreground">{it.title}</span>
                    <span className="block text-xs text-muted-foreground">{it.detail}</span>
                  </span>
                </span>
                {it.section && <ChevronRight aria-hidden className="w-4 h-4 text-muted-foreground shrink-0" />}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

"use client";

import React from "react";
import type { ChatTemplate, ChatUserSettings } from "@/types/chat";
import {
  ChatSettingsMainView,
  SettingsSection,
  ProfileSettingsView,
  NotificationsSettingsView,
  MessageTemplatesView,
} from "./settings";

/** Left column when chat settings are open: main list and its sub-pages. */
export function ChatSettingsColumn({
  section,
  onSelectSection,
  onExit,
  currentUser,
  userSettings,
  onSaveProfile,
  onUpdateSettings,
  onAddTemplate,
  onDeleteTemplate,
}: {
  section: SettingsSection | null;
  onSelectSection: (s: SettingsSection) => void;
  onExit: () => void;
  currentUser: any;
  userSettings: ChatUserSettings | null;
  onSaveProfile: (updates: { about: string }) => Promise<void>;
  onUpdateSettings: (updates: Partial<ChatUserSettings>) => Promise<boolean>;
  onAddTemplate: (tpl: Omit<ChatTemplate, "id" | "createdAt">) => Promise<void>;
  onDeleteTemplate: (id: string) => Promise<void>;
}) {
  const fullName = currentUser?.fullName || currentUser?.email?.split("@")[0] || "Your name";
  const about = userSettings?.about || "Hey there! I am using CampusFleet Chat.";
  return (
    <div className="flex-1 min-h-0 flex flex-col h-full bg-card overflow-hidden">
      {(!section || section === "main") && (
        <ChatSettingsMainView fullName={fullName} about={about} onSelectSection={onSelectSection} onBack={onExit} />
      )}

      {section === "profile" && (
        <ProfileSettingsView fullName={fullName} about={about} onSave={onSaveProfile} onBack={() => onSelectSection("main")} />
      )}

      {section === "notifications" && (
        <NotificationsSettingsView
          settings={
            userSettings || {
              userId: currentUser?.id || "usr_guest",
              fullName: currentUser?.fullName || "Your name",
              soundEnabled: true,
              notificationsEnabled: false,
              notificationTone: "Classic",
              notifications: { sound: true, mentionsOnly: false, desktop: false, tone: "Classic" },
              quickReplies: [],
              favorites: [],
            }
          }
          onUpdate={onUpdateSettings}
          onBack={() => onSelectSection("main")}
        />
      )}

      {section === "templates" && (
        <MessageTemplatesView
          templates={userSettings?.templates || []}
          onAddTemplate={onAddTemplate}
          onDeleteTemplate={onDeleteTemplate}
          onBack={() => onSelectSection("main")}
        />
      )}
    </div>
  );
}

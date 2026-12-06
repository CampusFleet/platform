"use client";

import React, { useState } from "react";
import { Bell, Volume2, Check } from "lucide-react";
import { Button, cn, useToast } from "@/components/ui";
import { SettingsHeader } from "./SettingsHeader";
import { NOTIFICATION_TONES, playNotificationTone } from "@/lib/chat-audio";
import { ChatUserSettings } from "@/types/chat";

/** 44 px switch (visual track 24 px). */
function Switch({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onToggle}
      className="shrink-0 h-11 w-14 -mr-1.5 inline-flex items-center justify-center rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className={cn("relative inline-flex h-6 w-11 rounded-full transition-colors duration-200", on ? "bg-primary" : "bg-subtle border border-input")}>
        <span
          className={cn(
            "absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200",
            on ? "translate-x-5" : "translate-x-0"
          )}
        />
      </span>
    </button>
  );
}

interface NotificationsSettingsViewProps {
  settings: ChatUserSettings;
  onUpdate: (updates: Partial<ChatUserSettings>) => Promise<boolean | void>;
  onBack: () => void;
}

export function NotificationsSettingsView({
  settings,
  onUpdate,
  onBack,
}: NotificationsSettingsViewProps) {
  const toast = useToast();
  const [messageNotifications, setMessageNotifications] = useState(
    settings.notificationsEnabled ?? false
  );
  const [soundEnabled, setSoundEnabled] = useState(
    settings.soundEnabled ?? settings.notifications?.sound ?? true
  );
  const [selectedTone, setSelectedTone] = useState<string>(
    settings.notificationTone || settings.notifications?.tone || "Classic"
  );
  const [testSuccess, setTestSuccess] = useState(false);

  const handleToggleNotifications = async () => {
    const nextVal = !messageNotifications;
    setMessageNotifications(nextVal);

    if (nextVal && typeof window !== "undefined" && "Notification" in window) {
      if (Notification.permission === "default") {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") {
          setMessageNotifications(false);
          await onUpdate({
            notificationsEnabled: false,
            notifications: {
              ...(settings.notifications || { mentionsOnly: false }),
              sound: soundEnabled,
              desktop: false,
            },
          });
          return;
        }
      } else if (Notification.permission === "denied") {
        toast("Notifications are blocked for this site. Allow them in your browser settings, then try again.", { tone: "error" });
        setMessageNotifications(false);
        return;
      }
    }

    await onUpdate({
      notificationsEnabled: nextVal,
      notifications: {
        ...(settings.notifications || { mentionsOnly: false }),
        sound: soundEnabled,
        desktop: nextVal,
      },
    });
  };

  const handleToggleSound = async () => {
    const nextVal = !soundEnabled;
    setSoundEnabled(nextVal);
    if (nextVal) {
      playNotificationTone(selectedTone);
    }
    await onUpdate({
      soundEnabled: nextVal,
      notifications: {
        ...(settings.notifications || { mentionsOnly: false }),
        sound: nextVal,
      },
    });
  };

  const handleSelectTone = async (tone: string) => {
    setSelectedTone(tone);
    playNotificationTone(tone);
    await onUpdate({
      notificationTone: tone,
      notifications: {
        ...(settings.notifications || { mentionsOnly: false }),
        sound: soundEnabled,
        tone: tone,
      },
    });
  };

  const handleTestNotification = () => {
    playNotificationTone(selectedTone);
    if (typeof window !== "undefined" && "Notification" in window) {
      if (Notification.permission === "granted") {
        new Notification("CampusFleet Chat", {
          body: "This is a test notification (check OS Do Not Disturb)",
          icon: "/favicon.ico",
        });
      } else if (Notification.permission === "default") {
        Notification.requestPermission().then((perm) => {
          if (perm === "granted") {
            new Notification("CampusFleet Chat", {
              body: "This is a test notification (check OS Do Not Disturb)",
              icon: "/favicon.ico",
            });
          }
        });
      }
    }
    setTestSuccess(true);
    toast("Test sent. If nothing appeared, check Do Not Disturb.", { tone: "info" });
    setTimeout(() => setTestSuccess(false), 2000);
  };

  return (
    <div className="flex flex-col h-full bg-card overflow-y-auto">
      <SettingsHeader title="Notifications" onBack={onBack} />

      <div className="p-4 space-y-3 max-w-md w-full">
        <div className="p-4 rounded-2xl border border-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Bell aria-hidden className="w-5 h-5 text-muted-foreground shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">Message pop-ups</p>
              <p className="text-xs text-muted-foreground mt-0.5">When this tab is in the background</p>
            </div>
          </div>
          <Switch on={messageNotifications} onToggle={handleToggleNotifications} label="Message pop-ups" />
        </div>

        <div className="p-4 rounded-2xl border border-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Volume2 aria-hidden className="w-5 h-5 text-muted-foreground shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">Sounds</p>
              <p className="text-xs text-muted-foreground mt-0.5">Play a sound for new messages</p>
            </div>
          </div>
          <Switch on={soundEnabled} onToggle={handleToggleSound} label="Notification sounds" />
        </div>

        <fieldset className="p-4 rounded-2xl border border-border space-y-3">
          <legend className="sr-only">Notification tone</legend>
          <p className="text-sm font-semibold text-foreground" aria-hidden>
            Tone
          </p>
          <div className="flex flex-wrap gap-2">
            {NOTIFICATION_TONES.map((tone) => {
              const isActive = selectedTone === tone;
              return (
                <button
                  key={tone}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => handleSelectTone(tone)}
                  className={cn(
                    "h-11 px-4 rounded-xl text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring inline-flex items-center gap-1.5",
                    isActive ? "bg-primary text-primary-foreground" : "bg-card border border-border text-foreground hover:bg-subtle"
                  )}
                >
                  {isActive && <Check aria-hidden className="w-4 h-4" />}
                  {tone}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">Tap a tone to hear it.</p>
        </fieldset>

        <Button variant="secondary" block onClick={handleTestNotification}>
          {testSuccess ? <Check aria-hidden className="w-4 h-4 text-success" /> : <Bell aria-hidden className="w-4 h-4" />}
          Send a test notification
        </Button>
      </div>
    </div>
  );
}

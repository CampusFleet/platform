"use client";
import React from "react";
import { Switch } from "@/components/ui";
import { PUSH_STATUS_LABEL } from "@/lib/client/push";
import { usePushToggle } from "../usePushToggle";

const HELP: Record<string, string> = {
  on: "Bus alerts show on this phone even when the app is closed.",
  off: "Get bus alerts on this phone even when the app is closed.",
  blocked: "Allow notifications for this site in your browser settings, then come back here.",
  "needs-install": "On iPhone and iPad: tap Share, then Add to Home Screen, open the app from there and turn this on (iOS 16.4 or later).",
  unsupported: "This browser cannot show notifications. Try Chrome, Edge, Firefox or Safari.",
};

/** "Notifications on this phone": Web Push for the current browser. */
export function PushNotificationsRow() {
  const { status, busy, turnOn, turnOff } = usePushToggle();
  const checked = status === "on";
  const canToggle = status === "on" || status === "off";
  const words = status ? PUSH_STATUS_LABEL[status] : "Checking…";

  return (
    <div aria-busy={status === null || busy || undefined} data-tour="settings-push-switch">
      <Switch
        label="Notifications on this phone"
        description={
          <>
            <span className="font-medium text-foreground" data-tour="settings-push-status">{words}.</span> {status ? HELP[status] : ""}
          </>
        }
        checked={checked}
        disabled={!canToggle || busy}
        onChange={(next) => void (next ? turnOn() : turnOff())}
      />
    </div>
  );
}

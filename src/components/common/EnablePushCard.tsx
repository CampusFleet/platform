"use client";
import React, { useEffect, useState } from "react";
import { BellRing, X } from "lucide-react";
import { Button, Card, IconButton } from "@/components/ui";
import { usePushToggle } from "./usePushToggle";

const DISMISS_KEY = "campusfleet_push_card_dismissed";

/**
 * One-time prompt to turn on push for this phone. Hidden when push is already on, blocked or unsupported,
 * and once dismissed (remembered in localStorage). On iPhone in a Safari tab it explains installing first.
 * Placed on the student home (CommuteHome) and the conductor hub. `tour` sets data-tour for coach-mark tours.
 */
export function EnablePushCard({
  message = "Get bus alerts on this phone, even when the app is closed.",
  className,
  tour,
}: {
  message?: string;
  className?: string;
  /** data-tour anchor for coach-mark tours. */
  tour?: string;
}) {
  const { status, busy, turnOn } = usePushToggle();
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(DISMISS_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* private mode: hide for this visit only */
    }
  };

  if (dismissed || (status !== "off" && status !== "needs-install")) return null;

  const needsInstall = status === "needs-install";
  return (
    <Card className={className} role="region" aria-label="Turn on notifications" data-tour={tour}>
      <div className="flex items-start gap-3 min-w-0">
        <div aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-info-soft text-info flex items-center justify-center">
          <BellRing className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-foreground">Turn on notifications</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {needsInstall
              ? "On iPhone and iPad, alerts only work in the installed app: tap Share, then Add to Home Screen, and open CampusFleet from there (iOS 16.4 or later)."
              : message}
          </p>
          {!needsInstall && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                loading={busy}
                onClick={async () => {
                  if (await turnOn()) dismiss();
                }}
              >
                Turn on
              </Button>
              <Button variant="ghost" onClick={dismiss}>
                Not now
              </Button>
            </div>
          )}
        </div>
        <IconButton label="Dismiss" icon={<X className="w-5 h-5" />} onClick={dismiss} />
      </div>
    </Card>
  );
}

export default EnablePushCard;

"use client";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/ui";
import { disablePush, enablePush, getPushStatus, type PushStatus } from "@/lib/client/push";

/** Push on/off for this browser, shared by Settings and EnablePushCard. `status` is null until checked. */
export function usePushToggle() {
  const toast = useToast();
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    getPushStatus().then((s) => alive && setStatus(s));
    return () => {
      alive = false;
    };
  }, []);

  /** Must be called from a tap handler (the permission prompt needs a user gesture). */
  const turnOn = useCallback(async () => {
    setBusy(true);
    const r = await enablePush();
    setBusy(false);
    if (r.ok) {
      setStatus("on");
      toast("Notifications are on for this phone.");
      return true;
    }
    setStatus(r.status);
    if (r.error) toast(r.error, { tone: "error" });
    else if (r.status === "blocked") toast("Notifications are blocked. Allow them for this site in your browser settings.", { tone: "error" });
    return false;
  }, [toast]);

  const turnOff = useCallback(async () => {
    setBusy(true);
    const r = await disablePush();
    setBusy(false);
    setStatus(await getPushStatus());
    if (r.ok) toast("Notifications are off for this phone.");
    else toast(r.error || "Could not turn off notifications.", { tone: "error" });
  }, [toast]);

  return { status, busy, turnOn, turnOff };
}

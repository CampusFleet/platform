"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, BusFront, AlertTriangle, CheckCircle2 } from "lucide-react";
import { Button, EmptyState, Sheet, Skeleton, cn } from "@/components/ui";
import type { InboxAudience } from "@/lib/notifications/audience";
import { isPushSubscribed, notificationBellDelayMs } from "@/lib/client/polling";

/**
 * Header bell: unread count + inbox sheet, fed by GET /api/notifications.
 * Adaptive jittered polling while the tab is visible and online: 120–140 s when Web Push
 * is subscribed, 60–70 s without push. Refreshes on tab resume (with 5 s cooldown) and reconnect.
 * `audience` limits the inbox to the portal on screen (see src/lib/notifications/audience.ts).
 */
type Item = {
  id: string;
  title: string;
  message: string;
  type: string | null;
  url: string | null;
  isRead: boolean;
  createdAt: string | null;
};

const RESUME_COOLDOWN_MS = 5_000;

function timeAgo(iso: string | null): string {
  if (!iso) return "";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function iconFor(type: string | null) {
  if (type === "SEAT_RELEASED" || type === "SOS") return <AlertTriangle aria-hidden className="w-4 h-4 text-danger" />;
  if (type === "SEAT_CONFIRM") return <AlertTriangle aria-hidden className="w-4 h-4 text-warning" />;
  if (type === "CHART_READY") return <BusFront aria-hidden className="w-4 h-4 text-primary" />;
  return <CheckCircle2 aria-hidden className="w-4 h-4 text-muted-foreground" />;
}

export function NotificationBell({ audience = "all" }: { audience?: InboxAudience }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [unread, setUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const lastFetchRef = useRef(0);
  const pushReadyRef = useRef(false);
  const aliveRef = useRef(true);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    lastFetchRef.current = Date.now();
    try {
      const res = await fetch(`/api/notifications?audience=${audience}`, { credentials: "include", cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = await res.json();
      if (!aliveRef.current) return;
      setItems(body.items || []);
      setUnread(body.unread || 0);
      setFailed(false);
    } catch {
      if (aliveRef.current) setFailed(true);
    } finally {
      busy.current = false;
      if (aliveRef.current) setLoaded(true);
    }
  }, [audience]);

  useEffect(() => {
    aliveRef.current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const isOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;
    const isVisible = () => typeof document === "undefined" || document.visibilityState === "visible";

    const refreshPushState = () => {
      void isPushSubscribed().then((ok) => {
        if (aliveRef.current) pushReadyRef.current = ok;
      });
    };
    const schedule = () => {
      if (!aliveRef.current) return;
      if (timer) clearTimeout(timer);
      if (!isOnline()) return;
      timer = setTimeout(async () => {
        if (isVisible() && isOnline()) await load();
        schedule();
      }, notificationBellDelayMs(pushReadyRef.current));
    };
    const onVisible = () => {
      if (!isVisible()) return;
      refreshPushState();
      if (isOnline() && Date.now() - lastFetchRef.current >= RESUME_COOLDOWN_MS) {
        if (timer) clearTimeout(timer);
        void load().finally(schedule);
      }
    };
    const onOnline = () => {
      refreshPushState();
      if (timer) clearTimeout(timer);
      if (isVisible()) void load().finally(schedule);
      else schedule();
    };
    const onOffline = () => {
      if (timer) clearTimeout(timer);
    };

    refreshPushState();
    if (isVisible() && isOnline()) void load().finally(schedule);
    else schedule();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      aliveRef.current = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [load]);

  const mark = async (body: { ids: string[] } | { all: true; audience: InboxAudience }) => {
    const ids = "all" in body ? null : new Set(body.ids);
    setItems((prev) => prev.map((n) => (!ids || ids.has(n.id) ? { ...n, isRead: true } : n)));
    setUnread((u) => (ids ? Math.max(0, u - items.filter((n) => ids.has(n.id) && !n.isRead).length) : 0));
    await fetch("/api/notifications", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => undefined);
  };

  const openItem = (n: Item) => {
    if (!n.isRead) void mark({ ids: [n.id] });
    if (n.url && n.url.startsWith("/") && !n.url.startsWith("//")) {
      setOpen(false);
      router.push(n.url);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          void load();
        }}
        className="relative inline-flex items-center justify-center w-11 h-11 shrink-0 rounded-xl text-foreground hover:bg-subtle transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        title="Notifications"
      >
        <Bell aria-hidden className="w-5 h-5" />
        {unread > 0 && (
          <span aria-hidden className="absolute top-1 right-1 min-w-5 h-5 px-1 rounded-full bg-danger text-white dark:text-black text-xs font-bold leading-5 text-center tabular-nums">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Notifications"
        footer={
          unread > 0 ? (
            <Button variant="secondary" block onClick={() => void mark({ all: true, audience })}>
              Mark all as read
            </Button>
          ) : undefined
        }
      >
        {!loaded ? (
          <div aria-busy="true" aria-label="Loading notifications" className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex gap-3 p-3">
                <Skeleton className="w-4 h-4 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-full" />
                </div>
              </div>
            ))}
          </div>
        ) : failed && items.length === 0 ? (
          <EmptyState
            title="Couldn't load notifications"
            action={
              <Button variant="secondary" onClick={() => void load()}>
                Try again
              </Button>
            }
          >
            Check your connection and try again.
          </EmptyState>
        ) : items.length === 0 ? (
          <EmptyState icon={<Bell className="w-5 h-5" />} title="No notifications yet">
            You'll see your bus updates here, like when the boarding chart is ready.
          </EmptyState>
        ) : (
          <ul className="-mx-2 space-y-1">
            {items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => openItem(n)}
                  className={cn(
                    "w-full text-left flex gap-3 p-3 rounded-xl transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    !n.isRead && "bg-brand-50 dark:bg-brand-950/40"
                  )}
                >
                  <span className="mt-0.5 shrink-0">{iconFor(n.type)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-2">
                      <span className={cn("text-sm min-w-0", n.isRead ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>
                        {n.title}
                      </span>
                      <span className="text-xs text-muted-foreground shrink-0">{timeAgo(n.createdAt)}</span>
                    </span>
                    {n.message && <span className="block text-sm text-muted-foreground mt-0.5 break-words">{n.message}</span>}
                  </span>
                  {!n.isRead && (
                    <>
                      <span className="mt-1.5 w-2 h-2 rounded-full bg-primary shrink-0" aria-hidden />
                      <span className="sr-only">Unread</span>
                    </>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Sheet>
    </>
  );
}

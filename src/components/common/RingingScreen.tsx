"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, X } from "lucide-react";
import { RING_VIBRATE, isRingTag } from "@/lib/push/ring-rules";
import { Button } from "@/components/ui";
/**
 * Full-screen ringing screen for call-style alerts (SOS, roll call) while the app is open on screen.
 * public/sw.js posts { type: "cf-ring" } when such a push arrives; the system notification still shows too.
 * Plays a two-tone ring (Web Audio, no file) for up to 30 s and vibrates where the phone allows it.
 * Any button stops the ringing on the server too (POST /api/push/ack) and closes the system notification.
 */
interface Ring {
  title: string;
  body: string;
  url: string;
  tag: string;
  actions: { action: string; title: string }[];
}
const RING_FOR_MS = 30_000;
function startTone(): () => void {
  let ctx: AudioContext | null = null;
  let timer = 0;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return () => undefined;
    ctx = new Ctx();
    const c = ctx;
    // Phone-like ring: two short tones, then a pause, every 2 s.
    const burst = () => {
      const t = c.currentTime;
      [0, 0.45].forEach((d) => {
        const g = c.createGain();
        g.gain.setValueAtTime(0, t + d);
        g.gain.linearRampToValueAtTime(0.25, t + d + 0.02);
        g.gain.setValueAtTime(0.25, t + d + 0.35);
        g.gain.linearRampToValueAtTime(0, t + d + 0.4);
        g.connect(c.destination);
        [440, 480].forEach((f) => {
          const o = c.createOscillator();
          o.frequency.value = f;
          o.connect(g);
          o.start(t + d);
          o.stop(t + d + 0.42);
        });
      });
    };
    void c.resume().catch(() => undefined);
    burst();
    timer = window.setInterval(burst, 2000);
  } catch {
    /* sound blocked: the screen and vibration still show */
  }
  return () => {
    window.clearInterval(timer);
    void ctx?.close().catch(() => undefined);
  };
}
export function RingingScreen() {
  const [ring, setRing] = useState<Ring | null>(null);
  const stopTone = useRef<() => void>(() => undefined);
  const stop = useCallback(() => {
    stopTone.current();
    stopTone.current = () => undefined;
    try {
      navigator.vibrate?.(0);
    } catch {
      /* not supported */
    }
  }, []);
  const finish = useCallback(
    async (r: Ring, action?: string) => {
      stop();
      setRing(null);
      void fetch("/api/push/ack", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tag: r.tag }) }).catch(() => undefined);
      try {
        const reg = await navigator.serviceWorker?.getRegistration("/");
        (await reg?.getNotifications({ tag: r.tag }))?.forEach((n) => n.close());
      } catch {
        /* no service worker */
      }
      if (action !== undefined) {
        // Same as tapping the system notification (pages read ?pushAction=, e.g. the roll call sheet).
        const u = new URL(r.url, window.location.origin);
        if (u.origin !== window.location.origin) return;
        if (action) u.searchParams.set("pushAction", action);
        window.location.assign(u.pathname + u.search + u.hash);
      }
    },
    [stop]
  );
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const onMessage = (e: MessageEvent) => {
      const d = e.data as Partial<Ring> & { type?: string };
      if (d?.type !== "cf-ring" || !isRingTag(d.tag) || document.visibilityState !== "visible") return;
      stop();
      setRing({ title: String(d.title || "CampusFleet"), body: String(d.body || ""), url: String(d.url || "/"), tag: d.tag, actions: Array.isArray(d.actions) ? d.actions.slice(0, 3) : [] });
      stopTone.current = startTone();
      try {
        navigator.vibrate?.(RING_VIBRATE);
      } catch {
        /* not supported */
      }
    };
    sw.addEventListener("message", onMessage);
    return () => sw.removeEventListener("message", onMessage);
  }, [stop]);
  // Ring for 30 s like a call; the screen stays until answered.
  useEffect(() => {
    if (!ring) return;
    const t = window.setTimeout(stop, RING_FOR_MS);
    return () => window.clearTimeout(t);
  }, [ring, stop]);
  useEffect(() => stop, [stop]);
  if (!ring) return null;
  const sos = ring.tag.startsWith("sos-");
  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="ring-title" aria-describedby="ring-body" className="fixed inset-0 z-[80] flex flex-col items-center justify-between bg-black/95 text-white p-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="w-full flex justify-end">
        <button type="button" aria-label="Dismiss" onClick={() => finish(ring)} className="w-11 h-11 rounded-full inline-flex items-center justify-center hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
          <X aria-hidden className="w-6 h-6" />
        </button>
      </div>
      <div className="flex flex-col items-center text-center gap-4 max-w-md">
        <span aria-hidden className={`w-24 h-24 rounded-full flex items-center justify-center motion-safe:animate-pulse ${sos ? "bg-danger" : "bg-primary"}`}>
          <BellRing className="w-12 h-12" />
        </span>
        <h2 id="ring-title" className="text-2xl font-bold">
          {ring.title}
        </h2>
        <p id="ring-body" className="text-base text-white/85 break-words">
          {ring.body}
        </p>
      </div>
      <div className="w-full max-w-md flex flex-col gap-3">
        {ring.actions.length > 0 ? (
          ring.actions.map((a) => (
            <Button key={a.action} size="lg" block onClick={() => finish(ring, a.action)}>
              {a.title}
            </Button>
          ))
        ) : (
          <Button size="lg" block variant={sos ? "danger" : "primary"} onClick={() => finish(ring, "")}>
            Open
          </Button>
        )}
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { clockOffsetMs, colourAt, type PassColourFeed } from "./pass-colour-shared";

/**
 * The bus pass colour of the current second (browser). `accept(feed, sentAt, receivedAt)` stores a feed from
 * the server and works out the phone's clock offset, so every phone changes colour on the same second.
 * `colour` is null when there is no feed for this second (no connection): show a neutral state then.
 * Also returns `nowMs` on the server clock, for the live "Valid · time" line.
 */
export function usePassColour() {
  const feed = useRef<PassColourFeed | null>(null);
  const offset = useRef(0);
  const [state, setState] = useState<{ colour: string | null; nowMs: number }>({ colour: null, nowMs: Date.now() });

  const accept = useCallback((f: PassColourFeed | null | undefined, sentAt: number, receivedAt: number) => {
    if (!f || !Array.isArray(f.colours) || typeof f.from !== "number") return;
    feed.current = f;
    offset.current = clockOffsetMs(f.serverNow, sentAt, receivedAt);
  }, []);

  useEffect(() => {
    const tick = () => {
      const now = Date.now();
      setState({ colour: colourAt(feed.current, now, offset.current), nowMs: now - offset.current });
    };
    tick();
    // 4 times a second, so the change lands within a quarter second of the true second.
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, []);

  /** Seconds of colours left in the feed (refresh well before it runs out). */
  const secondsLeft = () => (feed.current ? feed.current.from + feed.current.colours.length - Math.floor((Date.now() - offset.current) / 1000) : 0);
  return { colour: state.colour, serverNowMs: state.nowMs, accept, secondsLeft };
}

/** Staff (conductor) colour feed from GET /api/boarding/pass-colours, refreshed every minute. */
export function useStaffPassColour(enabled = true) {
  const { colour, accept } = usePassColour();
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      const sentAt = Date.now();
      try {
        const r = await fetch("/api/boarding/pass-colours", { cache: "no-store" });
        const d = await r.json();
        if (!stop && r.ok && d.success) accept(d, sentAt, Date.now());
      } catch {
        // keep the old feed; it runs out on its own and the button goes back to normal
      }
      if (!stop) timer = setTimeout(load, 60_000);
    };
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [enabled, accept]);
  return enabled ? colour : null;
}

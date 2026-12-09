import React from "react";
import type { ChannelHealthState, RecorderChannel } from "@/lib/mdvr/channels";
import { Badge, cn } from "@/components/ui";

/** One mapping for every screen that shows recorder camera health. Colour is never the only signal: a text label goes with it. */
export const CHANNEL_STATE_META: Record<ChannelHealthState, { label: string; tone: "green" | "red" | "neutral"; dot: string }> = {
  LIVE: { label: "Signal", tone: "green", dot: "bg-success" },
  NO_SIGNAL: { label: "No signal", tone: "red", dot: "bg-danger" },
  UNKNOWN: { label: "Not checked", tone: "neutral", dot: "bg-muted-foreground/40" },
};

export function ChannelHealthBadge({ channel }: { channel: RecorderChannel }) {
  const m = CHANNEL_STATE_META[channel.state];
  return (
    <Badge tone={m.tone} dot={channel.state === "LIVE"}>
      {m.label}
    </Badge>
  );
}

export function ChannelDot({ state, className }: { state: ChannelHealthState; className?: string }) {
  return <span aria-hidden className={cn("w-2 h-2 rounded-full shrink-0", CHANNEL_STATE_META[state].dot, className)} />;
}

/** "checked 3 min ago" for the health report time. */
export function healthAgeText(at: string | null, nowMs = Date.now()): string {
  if (!at) return "Not checked yet";
  const min = Math.max(0, Math.round((nowMs - new Date(at).getTime()) / 60_000));
  return min < 1 ? "Checked just now" : `Checked ${min} min ago`;
}
/** "Offline · last online 2 h ago" from the recorder's last heartbeat. */
export function offlineText(lastHeartbeat: string | null, nowMs = Date.now()): string {
  if (!lastHeartbeat) return "Offline";
  const min = Math.max(0, Math.round((nowMs - new Date(lastHeartbeat).getTime()) / 60_000));
  const ago = min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} days`;
  return `Offline · last online ${ago} ago`;
}

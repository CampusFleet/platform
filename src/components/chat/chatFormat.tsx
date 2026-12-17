import React from "react";
import { BusFront, Code2, Compass, GraduationCap, Heart, Shield, ThumbsUp, Ticket } from "lucide-react";

/** Shared chat display helpers (used by ChatPortalView, ChatMessageBubble, ChatComposer). */

export const QUICK_REACTIONS = [
  { id: "like", emoji: "👍", label: "React with thumbs up", icon: ThumbsUp, color: "text-warning" },
  { id: "heart", emoji: "❤️", label: "React with heart", icon: Heart, color: "text-danger fill-current" },
  { id: "bus", emoji: "🚌", label: "React with bus", icon: BusFront, color: "text-primary" },
];

export function renderReactionBadgeIcon(emoji: string) {
  if (emoji === "👍") return <ThumbsUp aria-hidden className="w-3.5 h-3.5 text-warning shrink-0" />;
  if (emoji === "❤️") return <Heart aria-hidden className="w-3.5 h-3.5 text-danger fill-current shrink-0" />;
  if (emoji === "🚌") return <BusFront aria-hidden className="w-3.5 h-3.5 text-primary shrink-0" />;
  return <span className="text-xs">{emoji}</span>;
}

export const MENTION_ROLES = [
  { tag: "@transportadmin", role: "transport_admin", label: "Transport admin", icon: Shield },
  { tag: "@transportmanager", role: "transport_manager", label: "Transport manager", icon: Compass },
  { tag: "@teacher", role: "teacher", label: "Class teacher", icon: GraduationCap },
  { tag: "@driver", role: "driver", label: "Bus driver", icon: BusFront },
  { tag: "@conductor", role: "conductor", label: "Bus conductor", icon: Ticket },
  { tag: "@developer", role: "developer", label: "Developer (bugs & suggestions)", icon: Code2 },
];

/** Message text with @mentions highlighted. `onPrimary` is true inside the sender's own (violet) bubble. */
export function renderFormattedText(text: string, onPrimary = false) {
  const parts = text.split(/(@[a-zA-Z0-9_-]+)/g);
  const chip = onPrimary
    ? "bg-white/20 text-current border-white/30"
    : "bg-brand-50 dark:bg-brand-950 text-primary border-brand-200 dark:border-brand-800";
  return parts.map((part, idx) => {
    if (part.startsWith("@")) {
      const roleMatch = MENTION_ROLES.find((r) => r.tag === part.toLowerCase());
      return (
        <span key={idx} className={`inline-flex items-center gap-1 px-1.5 rounded-md text-xs font-semibold border mx-0.5 align-baseline ${chip}`}>
          {roleMatch && <roleMatch.icon aria-hidden className="w-3 h-3" />}
          <span>{roleMatch ? roleMatch.tag : part}</span>
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

/** "17:34" */
/** "8:03 pm" (12-hour, as people in India read it). */
export function formatChatTime(isoString?: string) {
  if (!isoString) return "";
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
  } catch {
    return "";
  }
}

/** "Today", "Yesterday", "Monday" (this week), "12 Dec" or "12 Dec 2025". */
export function formatChatDateHeader(isoString?: string) {
  if (!isoString) return "Today";
  try {
    const d = new Date(isoString);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return "Today";
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
    const days = Math.floor((today.getTime() - d.getTime()) / 86400000);
    if (days >= 0 && days < 7) return d.toLocaleDateString("en-IN", { weekday: "long" });
    return d.toLocaleDateString("en-IN", d.getFullYear() === today.getFullYear() ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return "Today";
  }
}

/** Day of a message in the viewer's time zone (for date separators). */
export function chatDayKey(isoString?: string): string {
  const d = isoString ? new Date(isoString) : new Date();
  return isNaN(d.getTime()) ? "" : d.toDateString();
}

/** A fixed colour per person for their name and avatar in group chats (readable in light and dark mode). */
const SENDER_COLORS = [
  "text-rose-600 dark:text-rose-400",
  "text-emerald-700 dark:text-emerald-400",
  "text-sky-700 dark:text-sky-400",
  "text-amber-700 dark:text-amber-400",
  "text-violet-700 dark:text-violet-400",
  "text-teal-700 dark:text-teal-400",
  "text-fuchsia-700 dark:text-fuchsia-400",
  "text-orange-700 dark:text-orange-400",
];
export function senderColor(senderId: string | undefined): string {
  let h = 0;
  for (const ch of senderId || "") h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SENDER_COLORS[h % SENDER_COLORS.length];
}

/**
 * Who starts a new run of messages: a new day, another sender, or more than 5 minutes after the last one.
 * Pure (tested).
 */
export function startsRun(prev: { senderId?: string; createdAt?: string } | undefined, msg: { senderId?: string; createdAt?: string }): boolean {
  if (!prev) return true;
  if (prev.senderId !== msg.senderId) return true;
  if (chatDayKey(prev.createdAt) !== chatDayKey(msg.createdAt)) return true;
  const gap = new Date(msg.createdAt || 0).getTime() - new Date(prev.createdAt || 0).getTime();
  return !(gap >= 0 && gap <= 5 * 60_000);
}

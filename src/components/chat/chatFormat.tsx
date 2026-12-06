import React from "react";
import { BusFront, Compass, GraduationCap, Heart, Shield, ThumbsUp, Ticket } from "lucide-react";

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
export function formatChatTime(isoString?: string) {
  if (!isoString) return "";
  try {
    const d = new Date(isoString);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  } catch {
    return "";
  }
}

/** "Today", "Yesterday" or "Thursday, Oct 13" */
export function formatChatDateHeader(isoString?: string) {
  if (!isoString) return "Today";
  try {
    const d = new Date(isoString);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return "Today";
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
    return d.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
  } catch {
    return "Today";
  }
}

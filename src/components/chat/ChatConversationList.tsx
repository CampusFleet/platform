"use client";

import React from "react";
import { MessageSquare, Search, Settings as SettingsIcon, X } from "lucide-react";
import { ChatConversation, PASTEL_AVATARS, getInitials } from "@/types/chat";
import { Badge, EmptyState, IconButton, Input, Segmented, Skeleton, cn } from "@/components/ui";
import { formatChatTime } from "./chatFormat";

export type ChatFilter = "all" | "unread" | "favorites" | "groups";

function categoryLabel(conv: ChatConversation): string | null {
  if (conv.category === "bus" || conv.name.startsWith("Bus ")) return "Bus";
  if (conv.category === "class" || conv.id.startsWith("class-")) return "Class";
  if (conv.category === "campus" || conv.id.startsWith("campus-")) return "Campus";
  if (conv.category === "ops") return "Ops";
  if (conv.category === "emergency") return "Emergency";
  if (conv.category === "maintenance") return "Maintenance";
  if (conv.id === "campusfleet-main") return "Main";
  return null;
}

/** Left column of the chat: title, search, filters and the conversation list. */
export function ChatConversationList({
  conversations,
  filtered,
  activeConvId,
  loading,
  searchQuery,
  onSearchChange,
  activeFilter,
  onFilterChange,
  onSelect,
  onOpenSettings,
}: {
  conversations: ChatConversation[];
  filtered: ChatConversation[];
  activeConvId: string | null;
  loading: boolean;
  searchQuery: string;
  onSearchChange: (v: string) => void;
  activeFilter: ChatFilter;
  onFilterChange: (f: ChatFilter) => void;
  onSelect: (conv: ChatConversation) => void;
  onOpenSettings: () => void;
}) {
  const unreadTotal = conversations.reduce((acc, c) => acc + (c.unreadCount || 0), 0);

  return (
    <>
      <div className="px-4 pt-3 pb-2 flex items-center justify-between gap-2">
        <h1 className="text-xl sm:text-2xl font-bold text-foreground">Messages</h1>
        <IconButton label="Chat settings" icon={<SettingsIcon className="w-5 h-5" />} onClick={onOpenSettings} />
      </div>

      <div className="px-4 pb-2">
        <div className="relative">
          <label htmlFor="chat-search" className="sr-only">
            Search chats and messages
          </label>
          <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            id="chat-search"
            type="search"
            placeholder="Search chats and messages"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="pl-10 pr-12"
          />
          {searchQuery && (
            <IconButton label="Clear search" icon={<X className="w-4 h-4" />} onClick={() => onSearchChange("")} className="absolute right-0 top-0" />
          )}
        </div>
      </div>

      <div className="px-3 pb-2 border-b border-border">
        <Segmented<ChatFilter>
          label="Filter chats"
          value={activeFilter}
          onChange={onFilterChange}
          options={[
            { value: "all", label: "All" },
            { value: "unread", label: unreadTotal > 0 ? `Unread (${unreadTotal})` : "Unread" },
            { value: "favorites", label: "Favourites" },
            { value: "groups", label: "Groups" },
          ]}
        />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto pb-[calc(env(safe-area-inset-bottom)+5rem)] md:pb-0" aria-busy={loading}>
        {loading ? (
          <div className="p-3 space-y-1">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-3 p-3">
                <Skeleton className="w-11 h-11 rounded-full shrink-0" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-3/5" />
                  <Skeleton className="h-3 w-4/5" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState icon={<MessageSquare className="w-6 h-6" />} title="No chats found">
            {searchQuery ? "Try a different word." : "Your bus, class and campus chats will appear here."}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {filtered.map((conv, idx) => {
              const isSelected = conv.id === activeConvId;
              const tag = categoryLabel(conv);
              const unread = conv.unreadCount || 0;
              const time = formatChatTime(conv.lastMessage?.createdAt);
              return (
                <li key={conv.id}>
                  <button
                    type="button"
                    aria-current={isSelected ? "true" : undefined}
                    onClick={() => onSelect(conv)}
                    className={cn(
                      "w-full flex items-center gap-3 px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      isSelected ? "bg-subtle" : "hover:bg-subtle/60"
                    )}
                  >
                    <span
                      aria-hidden
                      className={`w-11 h-11 rounded-full flex items-center justify-center font-bold text-sm shrink-0 ${PASTEL_AVATARS[idx % PASTEL_AVATARS.length]}`}
                    >
                      {conv.avatarInitials || getInitials(conv.name)}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className={cn("text-sm truncate text-foreground", unread > 0 ? "font-bold" : "font-semibold")}>{conv.name}</span>
                          {tag && <Badge className="shrink-0">{tag}</Badge>}
                        </span>
                        {time && <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0 tabular-nums">{time}</span>}
                      </span>
                      <span className="mt-0.5 flex items-center justify-between gap-2">
                        <span className="text-sm text-muted-foreground truncate">
                          {conv.lastMessage?.senderName && <span className="font-medium text-foreground">{conv.lastMessage.senderName}: </span>}
                          {conv.lastMessage?.text || "No messages yet"}
                        </span>
                        {unread > 0 && (
                          <span className="min-w-6 h-6 px-1.5 rounded-full bg-primary text-primary-foreground text-xs font-bold flex items-center justify-center shrink-0 tabular-nums">
                            {unread}
                            <span className="sr-only"> unread</span>
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}

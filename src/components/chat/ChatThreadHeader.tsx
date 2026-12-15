"use client";

import React from "react";
import { ArrowLeft, MoreVertical, Search, X } from "lucide-react";
import { ChatConversation, PASTEL_AVATARS, getInitials } from "@/types/chat";
import { IconButton } from "@/components/ui";

/** Top bar of an open chat (back, name → details, search) and the in-chat search row. */
export function ChatThreadHeader({
  conversation,
  onBack,
  onOpenDetails,
  searchOpen,
  onToggleSearch,
  searchQuery,
  onSearchChange,
  onCloseSearch,
}: {
  conversation: ChatConversation;
  onBack: () => void;
  onOpenDetails: () => void;
  searchOpen: boolean;
  onToggleSearch: () => void;
  searchQuery: string;
  onSearchChange: (v: string) => void;
  onCloseSearch: () => void;
}) {
  return (
    <>
              {/* On a phone this is the only bar (the app header is hidden), so it clears the notch. */}
              <header className="shrink-0 h-[calc(4rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] md:h-16 md:pt-0 px-1 sm:px-4 border-b border-border flex items-center justify-between bg-card gap-1">
                <div className="flex items-center gap-1 sm:gap-2 min-w-0 flex-1">
                  <IconButton
                    label="Back to chats"
                    icon={<ArrowLeft className="w-5 h-5" />}
                    onClick={onBack}
                    className="md:hidden"
                  />
                  <button
                    type="button"
                    onClick={onOpenDetails}
                    className="flex items-center gap-3 min-w-0 flex-1 min-h-11 rounded-xl px-1 text-left hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      aria-hidden
                      className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm shrink-0 ${PASTEL_AVATARS[0]}`}
                    >
                      {conversation.avatarInitials || getInitials(conversation.name)}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-base font-semibold text-foreground truncate">{conversation.name}</span>
                      <span className="block text-xs text-muted-foreground">Tap for details</span>
                    </span>
                  </button>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <IconButton
                    label={searchOpen ? "Close search" : "Search in this chat"}
                    aria-expanded={searchOpen}
                    icon={<Search className="w-5 h-5" />}
                    onClick={onToggleSearch}
                    className={searchOpen ? "bg-subtle text-primary" : "text-muted-foreground"}
                  />
                  <IconButton
                    label="Chat details"
                    icon={<MoreVertical className="w-5 h-5" />}
                    onClick={onOpenDetails}
                    className="text-muted-foreground hidden sm:inline-flex"
                  />
                </div>
              </header>

              {searchOpen && (
                <div className="shrink-0 px-2 sm:px-4 py-1 bg-card border-b border-border flex items-center gap-1">
                  <label htmlFor="in-chat-search" className="sr-only">
                    Search in this chat
                  </label>
                  <Search aria-hidden className="w-4 h-4 text-muted-foreground shrink-0 ml-2" />
                  <input
                    id="in-chat-search"
                    type="search"
                    placeholder="Search in this chat"
                    value={searchQuery}
                    onChange={(e) => onSearchChange(e.target.value)}
                    className="flex-1 min-w-0 h-11 bg-transparent text-base sm:text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none"
                    autoFocus
                  />
                  {searchQuery && (
                    <IconButton label="Clear search" icon={<X className="w-4 h-4" />} onClick={() => onSearchChange("")} />
                  )}
                  <button
                    type="button"
                    onClick={onCloseSearch}
                    className="h-11 px-3 rounded-xl text-sm font-semibold text-primary hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Done
                  </button>
                </div>
              )}

    </>
  );
}

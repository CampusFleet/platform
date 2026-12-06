"use client";

import React from "react";
import { AtSign, BarChart2, Image as ImageIcon, MapPin, MessageSquare, Plus, Send, X } from "lucide-react";
import type { ChatTemplate } from "@/types/chat";
import { Badge, IconButton, cn } from "@/components/ui";
import { MENTION_ROLES } from "./chatFormat";

/**
 * Bottom of the open chat: reply banner, @mention / template / attachment pop-ups and the input row.
 * Sits at the end of the chat column (never covered by the bottom nav) and pads for the phone's safe area.
 */
export function ChatComposer({
  inputRef,
  fileInputRef,
  value,
  onChange,
  onSend,
  replyingTo,
  onCancelReply,
  isMentionOpen,
  mentionQuery,
  onInsertMention,
  isTemplatesOpen,
  onToggleTemplates,
  onCloseTemplates,
  onManageTemplates,
  templates,
  quickReplies,
  isAttachmentOpen,
  onToggleAttachment,
  onCloseAttachment,
  onOpenPoll,
  onMediaSelect,
}: {
  inputRef: React.RefObject<HTMLInputElement>;
  fileInputRef: React.RefObject<HTMLInputElement>;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSend: (customText?: string) => void;
  replyingTo: { id: string; senderName: string; text: string } | null;
  onCancelReply: () => void;
  isMentionOpen: boolean;
  mentionQuery: string;
  onInsertMention: (tag: string) => void;
  isTemplatesOpen: boolean;
  onToggleTemplates: () => void;
  onCloseTemplates: () => void;
  onManageTemplates: () => void;
  templates: ChatTemplate[];
  quickReplies: string[];
  isAttachmentOpen: boolean;
  onToggleAttachment: () => void;
  onCloseAttachment: () => void;
  onOpenPoll: () => void;
  onMediaSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  const popover = "absolute bottom-full mb-2 z-30 bg-card border border-border rounded-2xl shadow-lg max-w-[calc(100vw-2rem)]";
  const hasText = Boolean(value.trim());

  return (
    <div className="relative shrink-0 z-10 bg-card border-t border-border pb-[env(safe-area-inset-bottom)]">
      {isMentionOpen && (
        <div className={cn(popover, "left-3 sm:left-4 w-72 overflow-hidden")} role="listbox" aria-label="Mention a role">
          <p className="px-3 py-2 text-xs font-medium text-muted-foreground border-b border-border">Mention a role</p>
          <div className="max-h-56 overflow-y-auto">
            {MENTION_ROLES.filter((r) => r.tag.toLowerCase().includes(mentionQuery)).map((role) => (
              <button
                key={role.tag}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => onInsertMention(role.tag)}
                className="w-full min-h-11 px-3 py-2 flex items-center gap-3 text-left hover:bg-subtle focus-visible:outline-none focus-visible:bg-subtle"
              >
                <span aria-hidden className="w-8 h-8 rounded-lg bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center shrink-0">
                  <role.icon className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-foreground">{role.tag}</span>
                  <span className="block text-xs text-muted-foreground">{role.label}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {isTemplatesOpen && (
        <div className={cn(popover, "right-3 sm:right-4 w-80 p-2 space-y-2")}>
          <div className="flex items-center justify-between gap-2 pl-1">
            <span className="text-sm font-semibold text-foreground">Quick replies</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onManageTemplates}
                className="h-9 px-2 rounded-lg text-sm font-medium text-primary hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Manage
              </button>
              <IconButton size="sm" label="Close quick replies" icon={<X className="w-4 h-4" />} onClick={onCloseTemplates} />
            </div>
          </div>
          <div className="space-y-1 max-h-60 overflow-y-auto">
            {templates.length === 0 && quickReplies.length === 0 && (
              <p className="px-2 py-3 text-sm text-muted-foreground">No saved replies yet. Add some under Manage.</p>
            )}
            {templates.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onSend(t.message)}
                className="w-full text-left p-2.5 rounded-xl border border-border hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground truncate">{t.title}</span>
                  {t.useIn && <Badge className="shrink-0">{t.useIn}</Badge>}
                </span>
                <span className="block text-xs text-muted-foreground truncate">{t.message}</span>
              </button>
            ))}
            {quickReplies.map((template, idx) => (
              <button
                key={`qr_${idx}`}
                type="button"
                onClick={() => onSend(template)}
                className="w-full min-h-11 text-left px-2.5 py-2 rounded-xl text-sm text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {template}
              </button>
            ))}
          </div>
        </div>
      )}

      {isAttachmentOpen && (
        <>
          <div className="fixed inset-0 z-20" aria-hidden onClick={onCloseAttachment} />
          <div className={cn(popover, "left-3 sm:left-4 w-64 p-1.5")} role="menu" aria-label="Attach">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseAttachment();
                fileInputRef.current?.click();
              }}
              className="w-full flex items-center gap-3 p-2 rounded-xl text-left hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden className="w-10 h-10 rounded-xl bg-subtle text-muted-foreground flex items-center justify-center">
                <ImageIcon className="w-5 h-5" />
              </span>
              <span>
                <span className="block text-sm font-semibold text-foreground">Photo or file</span>
                <span className="block text-xs text-muted-foreground">Adds the file name to your message</span>
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseAttachment();
                onOpenPoll();
              }}
              className="w-full flex items-center gap-3 p-2 rounded-xl text-left hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden className="w-10 h-10 rounded-xl bg-subtle text-muted-foreground flex items-center justify-center">
                <BarChart2 className="w-5 h-5" />
              </span>
              <span>
                <span className="block text-sm font-semibold text-foreground">Poll</span>
                <span className="block text-xs text-muted-foreground">Ask the group</span>
              </span>
            </button>
          </div>
        </>
      )}

      <input ref={fileInputRef} type="file" multiple accept="image/*,.pdf,.doc,.docx" className="sr-only" tabIndex={-1} aria-hidden onChange={onMediaSelect} />

      {replyingTo && (
        <div className="flex items-center justify-between gap-2 pl-4 pr-1 py-1 bg-subtle border-b border-border">
          <div className="flex items-start gap-2 min-w-0">
            <span aria-hidden className="w-1 self-stretch rounded-full bg-primary shrink-0" />
            <div className="min-w-0">
              <span className="text-xs font-semibold text-primary block truncate">Replying to {replyingTo.senderName}</span>
              <span className="text-xs text-muted-foreground block truncate">{replyingTo.text}</span>
            </div>
          </div>
          <IconButton label="Cancel reply" icon={<X className="w-4 h-4" />} onClick={onCancelReply} />
        </div>
      )}

      <div className="flex items-center gap-1 px-2 sm:px-3 py-2">
        <IconButton
          label={isAttachmentOpen ? "Close attach menu" : "Attach a file or poll"}
          aria-expanded={isAttachmentOpen}
          icon={<Plus className={cn("w-5 h-5 transition-transform duration-200", isAttachmentOpen && "rotate-45")} />}
          onClick={onToggleAttachment}
          className="text-muted-foreground"
        />
        <IconButton
          label="Mention the transport admin"
          icon={<AtSign className="w-5 h-5" />}
          onClick={() => onInsertMention("@transportadmin")}
          className="text-muted-foreground hidden min-[400px]:inline-flex"
        />
        <label htmlFor="chat-composer" className="sr-only">
          Message
        </label>
        <input
          id="chat-composer"
          ref={inputRef}
          type="text"
          enterKeyHint="send"
          autoComplete="off"
          placeholder="Message (type @ to mention a role)"
          value={value}
          onChange={onChange}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onSend();
            }
          }}
          className="flex-1 min-w-0 h-11 px-4 rounded-full bg-subtle text-base sm:text-sm text-foreground placeholder:text-muted-foreground border border-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <IconButton
          label="Quick replies"
          aria-expanded={isTemplatesOpen}
          icon={<MessageSquare className="w-5 h-5" />}
          onClick={onToggleTemplates}
          className="text-muted-foreground"
        />
        {hasText ? (
          <IconButton label="Send message" variant="primary" icon={<Send className="w-5 h-5" />} onClick={() => onSend()} className="rounded-full" />
        ) : (
          <IconButton
            label="Send check-in: arrived at stop"
            variant="secondary"
            icon={<MapPin className="w-5 h-5" />}
            onClick={() => onSend("Check-in: Arrived at stop")}
            className="rounded-full"
          />
        )}
      </div>
    </div>
  );
}

"use client";

import React, { useState } from "react";
import { BarChart2, CheckCircle2, Circle, MoreVertical, Pencil } from "lucide-react";
import type { ChatMessage } from "@/types/chat";
import { Button, IconButton, Textarea, cn } from "@/components/ui";
import { MessageActionsMenu } from "./MessageActionsMenu";
import { ChatLocationCard } from "./ChatLocationCard";
import { cleanLocation } from "@/lib/chat/location";
import { getInitials } from "@/types/chat";
import { senderColor } from "./chatFormat";
import { QUICK_REACTIONS, formatChatTime, renderFormattedText, renderReactionBadgeIcon } from "./chatFormat";

/** One message in the thread: text bubble or poll, reactions, and its actions menu. State lives in ChatPortalView. */
export function ChatMessageBubble({
  msg,
  isMe,
  currentUserId,
  isEditing,
  editingText,
  onEditingTextChange,
  onCancelEdit,
  onSaveEdit,
  onStartEdit,
  onVote,
  onReact,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
  onReply,
  onCopy,
  onDelete,
  firstInRun = true,
  groupChat = false,
}: {
  msg: ChatMessage;
  isMe: boolean;
  /** First of a run of messages from the same person: shows their name (and avatar in groups). */
  firstInRun?: boolean;
  /** Group chat: other people's messages show a name and an avatar, as in WhatsApp groups. */
  groupChat?: boolean;
  currentUserId: string;
  isEditing: boolean;
  editingText: string;
  onEditingTextChange: (v: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onStartEdit: () => void;
  onVote: (optionId: string) => void;
  onReact: (emoji: string) => void;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onReply: () => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const time = formatChatTime(msg.createdAt);
  const loc = msg.attachments?.find((a) => a.type === "location");
  const sharedLocation = loc ? cleanLocation(loc) : null;

  return (
    <li className={cn("flex group min-w-0 gap-2", firstInRun ? "mt-3" : "mt-0.5", isMe ? "justify-end" : "justify-start")}>
      {!isMe && groupChat && (
        <span aria-hidden className="w-8 shrink-0">
          {firstInRun && <SenderAvatar msg={msg} />}
        </span>
      )}
      <div className={cn("flex flex-col min-w-0 flex-1", isMe ? "items-end" : "items-start")}>
      {!isMe && groupChat && firstInRun && (
        <span className={cn("text-xs font-semibold mb-1 ml-1 max-w-full truncate", senderColor(msg.senderId))}>
          {msg.senderName}
          {msg.senderRole && msg.senderRole !== "student" ? <span className="font-normal text-muted-foreground"> · {roleLabel(msg.senderRole)}</span> : null}
        </span>
      )}

      <div className={cn("flex items-start gap-1 w-full min-w-0", isMe ? "flex-row-reverse" : "flex-row")}>
        {isEditing ? (
          <div className="p-3 rounded-2xl bg-card border border-primary shadow-sm w-full max-w-[calc(100%-3rem)] sm:max-w-[75%] space-y-2">
            <label htmlFor={`edit-${msg.id}`} className="sr-only">
              Edit message
            </label>
            <Textarea
              id={`edit-${msg.id}`}
              rows={2}
              value={editingText}
              onChange={(e) => onEditingTextChange(e.target.value)}
              autoFocus
              className="min-h-[72px]"
            />
            <div className="flex items-center justify-end gap-2">
              <Button variant="ghost" onClick={onCancelEdit}>
                Cancel
              </Button>
              <Button onClick={onSaveEdit} disabled={!editingText.trim()}>
                Save
              </Button>
            </div>
          </div>
        ) : sharedLocation ? (
          <ChatLocationCard location={sharedLocation} isMe={isMe} senderName={msg.senderName} time={<time dateTime={msg.createdAt}>{time}</time>} />
        ) : msg.poll ? (
          <div className="w-full max-w-[calc(100%-3rem)] sm:max-w-md rounded-2xl p-4 shadow-sm border bg-card border-border space-y-3 min-w-0">
            <div className="flex items-start gap-3">
              <span aria-hidden className="w-9 h-9 rounded-xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center shrink-0">
                <BarChart2 className="w-4 h-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground break-words">{msg.poll.question}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {msg.poll.allowMultiple ? "Choose one or more" : "Choose one"} · {msg.poll.totalVotes}{" "}
                  {msg.poll.totalVotes === 1 ? "vote" : "votes"}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              {msg.poll.options.map((opt) => {
                const isVoted = Boolean(opt.voterIds?.includes(currentUserId));
                const percent = msg.poll!.totalVotes > 0 ? Math.round((opt.votes / msg.poll!.totalVotes) * 100) : 0;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={isVoted}
                    onClick={() => onVote(opt.id)}
                    className={cn(
                      "relative w-full min-h-11 text-left px-3 py-2.5 rounded-xl border overflow-hidden transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isVoted ? "border-primary" : "border-border hover:bg-subtle"
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn("absolute inset-y-0 left-0 transition-[width] duration-300", isVoted ? "bg-brand-100 dark:bg-brand-900/50" : "bg-subtle")}
                      style={{ width: `${percent}%` }}
                    />
                    <span className="relative flex items-center justify-between gap-3">
                      <span className="flex items-center gap-2 min-w-0">
                        {isVoted ? (
                          <CheckCircle2 aria-hidden className="w-4 h-4 text-primary shrink-0" />
                        ) : (
                          <Circle aria-hidden className="w-4 h-4 text-muted-foreground shrink-0" />
                        )}
                        <span className={cn("text-sm truncate", isVoted ? "font-semibold text-foreground" : "text-foreground")}>{opt.text}</span>
                      </span>
                      <span className="shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
                        {percent}% ({opt.votes})
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-2 text-xs text-muted-foreground border-t border-border">
              <span>Poll</span>
              <time dateTime={msg.createdAt}>{time}</time>
            </div>
          </div>
        ) : (
          <div
            className={cn(
              "px-3.5 py-2.5 rounded-2xl max-w-[calc(100%-3rem)] sm:max-w-[75%] min-w-0 text-sm",
              isMe ? "bg-primary text-primary-foreground rounded-tr-md" : "bg-card border border-border text-foreground rounded-tl-md"
            )}
          >
            {msg.replyTo && (
              <div
                className={cn(
                  "mb-2 px-2.5 py-1.5 rounded-xl border-l-4 text-xs min-w-0",
                  isMe ? "bg-black/15 border-white/70" : "bg-subtle border-primary text-foreground"
                )}
              >
                <div className="font-semibold truncate">{msg.replyTo.senderName}</div>
                <div className="opacity-90 truncate">{msg.replyTo.text}</div>
              </div>
            )}

            <div className="whitespace-pre-wrap break-words">
              {renderFormattedText(msg.text, isMe)}
              {msg.isEdited && <span className={cn("text-xs ml-1.5", isMe ? "opacity-80" : "text-muted-foreground")}>(edited)</span>}
            </div>

            <time dateTime={msg.createdAt} className={cn("block text-xs mt-1 text-right tabular-nums", isMe ? "opacity-80" : "text-muted-foreground")}>
              {time}
            </time>
          </div>
        )}

        {!isEditing && (
          <div className="relative shrink-0">
            <IconButton
              label="Message actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              icon={<MoreVertical className="w-4 h-4" />}
              onClick={onToggleMenu}
              className={cn(
                "text-muted-foreground md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100",
                menuOpen && "bg-subtle md:opacity-100"
              )}
            />
            <MessageActionsMenu
              isOpen={menuOpen}
              onClose={onCloseMenu}
              onReact={onReact}
              onReply={onReply}
              onCopy={onCopy}
              onEdit={isMe ? onStartEdit : undefined}
              onDelete={onDelete}
              isMe={isMe}
            />
          </div>
        )}
      </div>

      {msg.reactions && msg.reactions.length > 0 && (
        <div className={cn("flex flex-wrap items-center gap-1 mt-1", isMe ? "mr-12" : "ml-1")}>
          {msg.reactions.map((r, ri) => (
            <button
              key={ri}
              type="button"
              onClick={() => onReact(r.emoji)}
              aria-label={`${r.emoji} ${r.count}. Tap to toggle your reaction.`}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-full text-xs bg-card border border-border hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {renderReactionBadgeIcon(r.emoji)}
              <span className="font-semibold text-muted-foreground tabular-nums">{r.count}</span>
            </button>
          ))}
        </div>
      )}

      {/* Desktop hover shortcuts; on phones the same actions are in the menu. */}
      {!isEditing && (
        <div className={cn("hidden md:group-hover:flex md:group-focus-within:flex items-center gap-1 mt-0.5", isMe ? "mr-12" : "ml-1")}>
          {QUICK_REACTIONS.map((qr) => (
            <IconButton key={qr.id} size="sm" label={qr.label} icon={<qr.icon className={`w-4 h-4 ${qr.color}`} />} onClick={() => onReact(qr.emoji)} />
          ))}
          {isMe && (
            <IconButton size="sm" label="Edit message" icon={<Pencil className="w-4 h-4" />} onClick={onStartEdit} className="text-muted-foreground" />
          )}
        </div>
      )}
      </div>
    </li>
  );
}

const ROLE_LABELS: Record<string, string> = {
  teacher: "Teacher",
  driver: "Driver",
  conductor: "Conductor",
  transport_admin: "Transport admin",
  transport_manager: "Transport manager",
  admin: "Admin",
};
const roleLabel = (r: string) => ROLE_LABELS[r] || r.replace(/_/g, " ");

/** Sender's profile photo (GET /api/chat/avatar, only for people in this chat), else their initials. */
function SenderAvatar({ msg }: { msg: ChatMessage }) {
  const [failed, setFailed] = useState(false);
  const canLoad = !failed && msg.senderId && msg.senderId !== "system" && msg.senderId !== "usr_guest" && msg.conversationId;
  return (
    <span className={cn("relative w-8 h-8 rounded-full overflow-hidden flex items-center justify-center text-xs font-semibold bg-subtle", senderColor(msg.senderId))}>
      {getInitials(msg.senderName || "?")}
      {canLoad && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/chat/avatar/${encodeURIComponent(msg.senderId)}?c=${encodeURIComponent(msg.conversationId)}`}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className="absolute inset-0 w-full h-full object-cover"
        />
      )}
    </span>
  );
}

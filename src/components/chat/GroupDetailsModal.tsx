"use client";

import React, { useState, useMemo } from "react";
import { Info, Users, Image as ImageIcon, Star, MessageSquare, Archive, VolumeX, MinusCircle, LogOut, Trash2, Search, FileText } from "lucide-react";
import { ChatConversation, ChatMessage, getInitials } from "@/types/chat";
import { Badge, EmptyState, Input, Segmented, Sheet, cn, useConfirm, useToast } from "@/components/ui";

interface GroupDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  conversation: ChatConversation | null;
  messages: ChatMessage[];
  currentUserRole?: string;
  onClearChat?: () => void;
  onMuteToggle?: () => void;
  onStarToggle?: () => void;
}

type TabType = "info" | "members" | "media" | "starred";

interface MemberItem {
  id: string;
  name: string;
  role: string;
  roleBadge: "SUPER_ADMIN" | "ADMIN" | "DISPATCHER" | "TEACHER" | "DRIVER" | "CONDUCTOR" | "MEMBER";
  initials: string;
  avatarBg: string;
  lastSeen: string;
}

function ActionRow({
  icon: Icon,
  label,
  onClick,
  danger,
}: {
  icon: typeof Info;
  label: string;
  onClick?: () => void;
  danger?: boolean;
}) {
  const available = Boolean(onClick);
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!available}
      className={cn(
        "w-full min-h-11 px-4 py-2.5 flex items-center gap-3 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed",
        danger ? "text-danger hover:bg-danger-soft" : "text-foreground hover:bg-subtle",
        !available && "opacity-60 hover:bg-transparent"
      )}
    >
      <Icon aria-hidden className={cn("w-4 h-4 shrink-0", !danger && "text-muted-foreground")} />
      <span className="flex-1">{label}</span>
      {!available && <span className="text-xs text-muted-foreground">Not available yet</span>}
    </button>
  );
}

export function GroupDetailsModal({
  isOpen,
  onClose,
  conversation,
  messages,
  currentUserRole = "admin",
  onClearChat,
  onMuteToggle,
  onStarToggle,
}: GroupDetailsModalProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [activeTab, setActiveTab] = useState<TabType>("info");
  const [memberSearchQuery, setMemberSearchQuery] = useState("");
  const [mediaSubTab, setMediaSubTab] = useState<"media" | "docs">("media");

  // Member lists are not stored yet (channels are computed from buses, classes and campuses).
  // Never show made-up people as members.
  const membersList: MemberItem[] = useMemo(() => [], []);

  const filteredMembers = useMemo(() => {
    if (!memberSearchQuery.trim()) return membersList;
    const q = memberSearchQuery.toLowerCase();
    return membersList.filter((m) => m.name.toLowerCase().includes(q) || m.roleBadge.toLowerCase().includes(q));
  }, [membersList, memberSearchQuery]);

  // Attachments found in the loaded messages. No sample images: an empty chat shows an empty state.
  const mediaItems = useMemo(() => {
    const list: { id: string; url: string; name?: string; type: string; date: string }[] = [];
    if (messages && Array.isArray(messages)) {
      messages.forEach((m) => {
        if (m && m.attachments && Array.isArray(m.attachments)) {
          m.attachments.forEach((a, i) => {
            // Shared locations are not media (they would show as a broken image).
            if (a && a.url && a.type !== "location") {
              list.push({
                id: `${m.id}-${i}`,
                url: a.url,
                name: a.name || `Attachment ${i + 1}`,
                type: a.type || "image",
                date: m.createdAt || "",
              });
            }
          });
        }
      });
    }
    return list;
  }, [messages]);

  const images = mediaItems.filter((i) => i.type === "image" || i.type.startsWith("image"));
  const docs = mediaItems.filter((i) => !(i.type === "image" || i.type.startsWith("image")));

  const memberRoleTag = currentUserRole === "admin" || currentUserRole === "transport_admin" ? "Admin" : "Member";

  if (!isOpen || !conversation) return null;

  const clearChat = async () => {
    const ok = await confirm({
      title: "Clear this chat?",
      message: "Messages are removed from this screen only. Other members still see them.",
      confirmLabel: "Clear chat",
      destructive: true,
    });
    if (!ok) return;
    onClearChat?.();
    toast("Chat cleared on this device.", { tone: "success" });
  };

  return (
    <Sheet open={isOpen} onClose={onClose} title="Chat details" className="sm:max-w-2xl">
      <div className="space-y-4">
        <Segmented<TabType>
          label="Chat details sections"
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { value: "info", label: <span className="inline-flex items-center gap-1.5"><Info aria-hidden className="w-4 h-4" />Info</span> },
            { value: "members", label: <span className="inline-flex items-center gap-1.5"><Users aria-hidden className="w-4 h-4" />Members</span> },
            { value: "media", label: <span className="inline-flex items-center gap-1.5"><ImageIcon aria-hidden className="w-4 h-4" />Media</span> },
            { value: "starred", label: <span className="inline-flex items-center gap-1.5"><Star aria-hidden className="w-4 h-4" />Starred</span> },
          ]}
        />

        {activeTab === "info" && (
          <div className="space-y-5">
            <div className="flex flex-col items-center text-center gap-1">
              <span
                aria-hidden
                className={cn(
                  "w-20 h-20 rounded-full flex items-center justify-center font-bold text-2xl mb-2",
                  conversation.avatarBg || "bg-brand-100 dark:bg-brand-900 text-primary"
                )}
              >
                {conversation.avatarInitials || getInitials(conversation.name)}
              </span>
              <p className="text-base font-semibold text-foreground break-words">{conversation.name}</p>
              <div className="flex items-center justify-center gap-2">
                <span className="text-xs text-muted-foreground">Member list not available yet</span>
                <Badge>You: {memberRoleTag}</Badge>
              </div>
            </div>

            <section aria-labelledby="chat-actions" className="space-y-2">
              <h3 id="chat-actions" className="text-xs font-medium text-muted-foreground px-1">
                Chat actions
              </h3>
              <div className="divide-y divide-border border border-border rounded-2xl overflow-hidden">
                <ActionRow icon={MessageSquare} label="Mark as unread" />
                <ActionRow
                  icon={Star}
                  label="Star"
                  onClick={
                    onStarToggle
                      ? () => {
                          onStarToggle();
                          toast("Chat starred.", { tone: "success" });
                        }
                      : undefined
                  }
                />
                <ActionRow icon={Archive} label="Archive" />
                <ActionRow
                  icon={VolumeX}
                  label="Mute this chat"
                  onClick={
                    onMuteToggle
                      ? () => {
                          onMuteToggle();
                          toast("Notifications muted for this chat.", { tone: "success" });
                        }
                      : undefined
                  }
                />
              </div>
            </section>

            <section className="space-y-2">
              <div className="divide-y divide-border border border-border rounded-2xl overflow-hidden">
                <ActionRow icon={MinusCircle} label="Clear chat" danger onClick={onClearChat ? clearChat : undefined} />
                <ActionRow icon={LogOut} label="Leave group" danger />
                <ActionRow icon={Trash2} label="Remove from inbox" danger />
              </div>
              <p className="text-xs text-muted-foreground px-1">Clear chat removes messages from this screen only.</p>
            </section>
          </div>
        )}

        {activeTab === "members" && (
          <div className="space-y-3">
            <div className="relative">
              <label htmlFor="member-search" className="sr-only">
                Search members
              </label>
              <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                id="member-search"
                type="search"
                value={memberSearchQuery}
                onChange={(e) => setMemberSearchQuery(e.target.value)}
                placeholder="Search members"
                className="pl-10"
                disabled={membersList.length === 0}
              />
            </div>
            {filteredMembers.length === 0 ? (
              <EmptyState icon={<Users className="w-6 h-6" />} title={membersList.length === 0 ? "Member list not available yet" : "No members match"}>
                {membersList.length === 0
                  ? "Chats are created from buses, classes and campuses, so there is no stored member list."
                  : "Try another name."}
              </EmptyState>
            ) : (
              <ul className="divide-y divide-border">
                {filteredMembers.map((m) => (
                  <li key={m.id} className="py-3 flex items-center gap-3 min-w-0">
                    <span aria-hidden className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${m.avatarBg}`}>
                      {m.initials}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-foreground truncate">{m.name}</div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <Badge>{m.roleBadge}</Badge>
                        <span className="text-xs text-muted-foreground truncate">{m.lastSeen}</span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {activeTab === "media" && (
          <div className="space-y-3">
            <Segmented<"media" | "docs">
              label="Media type"
              value={mediaSubTab}
              onChange={setMediaSubTab}
              options={[
                { value: "media", label: "Photos" },
                { value: "docs", label: "Files" },
              ]}
            />
            {mediaSubTab === "media" ? (
              images.length === 0 ? (
                <EmptyState icon={<ImageIcon className="w-6 h-6" />} title="No photos yet">
                  Photos shared in this chat will appear here.
                </EmptyState>
              ) : (
                <ul className="grid grid-cols-3 gap-2">
                  {images.map((item) => (
                    <li key={item.id} className="aspect-square rounded-xl overflow-hidden bg-subtle border border-border">
                      <a href={item.url} target="_blank" rel="noopener noreferrer" className="block w-full h-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <img src={item.url} alt={item.name || "Shared photo"} className="w-full h-full object-cover" />
                      </a>
                    </li>
                  ))}
                </ul>
              )
            ) : docs.length === 0 ? (
              <EmptyState icon={<FileText className="w-6 h-6" />} title="No files yet">
                Files shared in this chat will appear here.
              </EmptyState>
            ) : (
              <ul className="space-y-2">
                {docs.map((doc) => (
                  <li key={doc.id}>
                    <a
                      href={doc.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-3 rounded-xl border border-border hover:bg-subtle flex items-center gap-3 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span aria-hidden className="w-9 h-9 rounded-xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center shrink-0">
                        <FileText className="w-4 h-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-foreground truncate">{doc.name}</span>
                        {doc.date && <span className="block text-xs text-muted-foreground">{new Date(doc.date).toLocaleDateString()}</span>}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {activeTab === "starred" && (
          <EmptyState icon={<Star className="w-6 h-6" />} title="No starred messages">
            Starred messages will appear here.
          </EmptyState>
        )}
      </div>
    </Sheet>
  );
}

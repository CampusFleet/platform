"use client";

import React, { useState, useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { store } from "@/lib/client-store";
import { createMessageId } from "@/lib/id";
import {
  ChatConversation,
  ChatMessage,
  ChatTemplate,
  ChatUserSettings,
} from "@/types/chat";
import { playNotificationTone } from "@/lib/chat-audio";
import type { SettingsSection } from "./settings";
import { ChatSettingsColumn } from "./ChatSettingsColumn";
import { GroupDetailsModal } from "./GroupDetailsModal";
import { MobileBottomNav } from "@/components/common/MobileBottomNav";
import { ChevronDown, MessageSquare, X } from "lucide-react";
import { Alert, Button, EmptyState, IconButton, Skeleton, useConfirm, useToast } from "@/components/ui";
import { ChatConversationList, type ChatFilter } from "./ChatConversationList";
import { ChatMessageBubble } from "./ChatMessageBubble";
import { ChatComposer } from "./ChatComposer";
import { ChatPollSheet } from "./ChatPollSheet";
import { ChatThreadHeader } from "./ChatThreadHeader";
import { chatDayKey, formatChatDateHeader, startsRun } from "./chatFormat";
import { useChatPolls } from "./useChatPolls";

/**
 * Chat portal: conversation list (ChatConversationList), open thread (ChatMessageBubble), composer
 * (ChatComposer) and settings sub-views. All fetching and message state live here.
 */
export function ChatPortalView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const confirm = useConfirm();
  const toast = useToast();

  // Active view states
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  /** The person's bus changed, so they left the old bus group (server: trackBusGroups). */
  const [busNotice, setBusNotice] = useState<{ left: string[]; joined: string[]; at: string } | null>(null);
  const [busNoticeHidden, setBusNoticeHidden] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [leftView, setLeftView] = useState<"messages" | "settings">("messages");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<ChatFilter>("all");
  const [inputMessage, setInputMessage] = useState("");
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingConversations, setLoadingConversations] = useState(true);

  // Replying & Context Menu states
  const [replyingTo, setReplyingTo] = useState<{ id: string; senderName: string; text: string } | null>(null);
  const [activeMessageMenuId, setActiveMessageMenuId] = useState<string | null>(null);

  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatSearchQuery, setInChatSearchQuery] = useState("");

  // Mention system
  const [isMentionOpen, setIsMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState("");

  // Drawer & Popover states
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [isAttachmentOpen, setIsAttachmentOpen] = useState(false);
  const [isTemplatesOpen, setIsTemplatesOpen] = useState(false);
  const [activeSettingSection, setActiveSettingSection] = useState<SettingsSection | null>("main");

  // Media
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Message edit CRUD
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessageText, setEditingMessageText] = useState("");

  // User info & settings
  const [currentUser, setCurrentUser] = useState<any>(() => store.getCurrentUser());
  const [userSettings, setUserSettings] = useState<ChatUserSettings | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isUserScrolledUpRef = useRef(false);
  const prevConvIdRef = useRef<string | null>(null);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState(false);
  const messagesRef = useRef<ChatMessage[]>([]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Dedicated container-only scroll: NEVER scrolls outer window or pushes headers off screen
  const scrollToBottom = (smooth = true) => {
    const container = messagesContainerRef.current;
    if (!container) return;
    container.scrollTo({
      top: container.scrollHeight,
      behavior: smooth ? "smooth" : "auto",
    });
  };

  const handleContainerScroll = () => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    // If user is more than 120px above the bottom, consider them reading older history
    const isUp = distanceFromBottom > 120;
    isUserScrolledUpRef.current = isUp;
    setShowScrollBottomBtn(isUp);
  };

  // Keyboard opens / closes (the message list gets shorter or taller): stay on the latest message, as in
  // any chat app, unless the person scrolled up to read older ones.
  useEffect(() => {
    const el = messagesContainerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let last = el.clientHeight;
    const ro = new ResizeObserver(() => {
      const h = el.clientHeight;
      if (h !== last && !isUserScrolledUpRef.current) el.scrollTop = el.scrollHeight;
      last = h;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeConvId]);
  // Sync user state
  useEffect(() => {
    const unsub = store.subscribe(() => {
      setCurrentUser(store.getCurrentUser());
    });
    return unsub;
  }, []);

  // Fetch conversations and user settings on mount
  useEffect(() => {
    loadConversations();
    loadSettings();

    // Check query params for initial route
    const cid = searchParams.get("c");
    const view = searchParams.get("view");
    if (cid) setActiveConvId(cid);
    if (view === "settings") {
      setLeftView("settings");
      setActiveSettingSection("main");
    }
  }, [searchParams]);

  // Load messages when active conversation changes
  // Not while the list is loading or for a chat the person is not in (old bus): the server would say 403.
  const activeIsMine = Boolean(activeConvId && conversations.some((c) => c.id === activeConvId));
  useEffect(() => {
    if (!activeConvId || !activeIsMine) return;
    loadMessages(activeConvId);

    // Set up light polling every 4 seconds for live chat
    const interval = setInterval(() => {
      loadMessages(activeConvId, true);
    }, 4000);

    return () => clearInterval(interval);
  }, [activeConvId, activeIsMine]);

  // Safe scroll effect: jumps on conversation change, smooth scrolls only if user is at the bottom
  useEffect(() => {
    if (!activeConvId) return;

    if (prevConvIdRef.current !== activeConvId) {
      prevConvIdRef.current = activeConvId;
      isUserScrolledUpRef.current = false;
      setShowScrollBottomBtn(false);
      const timer = setTimeout(() => scrollToBottom(false), 60);
      return () => clearTimeout(timer);
    }

    if (!isUserScrolledUpRef.current) {
      const timer = setTimeout(() => scrollToBottom(true), 60);
      return () => clearTimeout(timer);
    }
  }, [messages, activeConvId]);

  const loadConversations = async () => {
    try {
      const res = await fetch("/api/chat/conversations");
      const data = await res.json();
      if (data.success && data.conversations) {
        setConversations(data.conversations);
        setBusNotice(data.busNotice ?? null);
        if (data.busNotice?.at) setBusNoticeHidden(localStorage.getItem("chat:busNotice:seen") === data.busNotice.at);
        const queryC = searchParams.get("c");
        // If query param matches an active valid conversation
        if (queryC && data.conversations.some((c: any) => c.id === queryC)) {
          setActiveConvId(queryC);
        } else if (queryC) {
          // A chat they are no longer in (e.g. the old bus): keep it open to say so.
          setActiveConvId(queryC);
        } else if (!activeConvId || !data.conversations.some((c: any) => c.id === activeConvId)) {
          // If unset or invalid (e.g. old corridor route), default to the first valid channel
          if (data.conversations.length > 0 && window.innerWidth >= 768) {
            setActiveConvId(data.conversations[0].id);
          }
        }
      }
    } catch (err) {
      console.error("Failed to load conversations:", err);
    } finally {
      setLoadingConversations(false);
    }
  };

  const loadSettings = async () => {
    try {
      const res = await fetch("/api/chat/settings");
      const data = await res.json();
      if (data.success && data.settings) {
        setUserSettings(data.settings);
      }
    } catch (err) {
      console.error("Failed to load chat settings:", err);
    }
  };

  const handleUpdateSettings = async (updates: Partial<ChatUserSettings>): Promise<boolean> => {
    setUserSettings((prev) => (prev ? { ...prev, ...updates } : (updates as ChatUserSettings)));
    try {
      const res = await fetch("/api/chat/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      const data = await res.json();
      return Boolean(data.success);
    } catch (err) {
      console.error("Failed to update chat settings:", err);
      return false;
    }
  };

  const handleSaveProfile = async (updates: { about: string }) => {
    await handleUpdateSettings(updates);
  };

  const handleAddTemplate = async (newTpl: Omit<ChatTemplate, "id" | "createdAt">) => {
    const templateItem: ChatTemplate = {
      ...newTpl,
      id: `tpl_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      createdAt: new Date().toISOString(),
    };
    const updatedTemplates = [...(userSettings?.templates || []), templateItem];
    await handleUpdateSettings({ templates: updatedTemplates });
  };

  const handleDeleteTemplate = async (templateId: string) => {
    const updatedTemplates = (userSettings?.templates || []).filter((t) => t.id !== templateId);
    await handleUpdateSettings({ templates: updatedTemplates });
  };

  const loadMessages = async (convId: string, isPoll = false) => {
    if (!isPoll) setLoadingMessages(true);
    try {
      const res = await fetch(`/api/chat/messages?conversationId=${convId}`);
      const data = await res.json();
      if (data.success && data.messages) {
        const newMsgs: ChatMessage[] = data.messages;
        if (isPoll && newMsgs.length > 0 && messagesRef.current.length > 0) {
          const prevLastId = messagesRef.current[messagesRef.current.length - 1]?.id;
          const newLastMsg = newMsgs[newMsgs.length - 1];
          if (newLastMsg && newLastMsg.id !== prevLastId && newLastMsg.senderId !== currentUser?.id) {
            // Sound notification
            if (userSettings?.soundEnabled !== false) {
              const tone = userSettings?.notificationTone || userSettings?.notifications?.tone || "Classic";
              playNotificationTone(tone);
            }
            // Desktop push notification if enabled
            if (
              userSettings?.notificationsEnabled &&
              typeof window !== "undefined" &&
              "Notification" in window &&
              Notification.permission === "granted" &&
              document.visibilityState !== "visible"
            ) {
              new Notification(newLastMsg.senderName || "CampusFleet Chat", {
                body: newLastMsg.text || "New message received",
                icon: "/favicon.ico",
              });
            }
          }
        }
        setMessages(newMsgs);
      }
    } catch (err) {
      console.error("Failed to load messages:", err);
    } finally {
      if (!isPoll) setLoadingMessages(false);
    }
  };

  const handleSendMessage = async (customText?: string) => {
    const textToSend = (customText || inputMessage).trim();
    if (!textToSend || !activeConvId) return;

    const currentReply = replyingTo;
    setInputMessage("");
    setReplyingTo(null);
    setIsMentionOpen(false);
    setIsTemplatesOpen(false);

    // Optimistic UI update using Enterprise TypeID
    const tempId = createMessageId();
    const optimisticMsg: ChatMessage = {
      id: tempId,
      conversationId: activeConvId,
      senderId: currentUser?.id || "usr_guest",
      senderName: currentUser?.fullName || currentUser?.email?.split("@")[0] || "Me",
      senderRole: currentUser?.role || "student",
      mine: true,
      text: textToSend,
      replyTo: currentReply ? currentReply : undefined,
      createdAt: new Date().toISOString(),
      reactions: [],
    };
    isUserScrolledUpRef.current = false;
    setShowScrollBottomBtn(false);
    setMessages((prev) => [...prev, optimisticMsg]);
    setTimeout(() => scrollToBottom(true), 40);

    try {
      const res = await fetch("/api/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: activeConvId,
          text: textToSend,
          senderId: currentUser?.id,
          senderName: currentUser?.fullName || currentUser?.email?.split("@")[0] || "Me",
          senderRole: currentUser?.role || "student",
          replyTo: currentReply ? currentReply : undefined,
        }),
      });
      const data = await res.json();
      if (data.success && data.message) {
        setMessages((prev) => prev.map((m) => (m.id === tempId ? data.message : m)));
        // Refresh conversations to update last message preview
        loadConversations();
      }
    } catch (err) {
      console.error("Failed to send message:", err);
    }
  };

  // Share the current position as a map (like WhatsApp), after asking. The phone asks for permission once.
  const [sharingLocation, setSharingLocation] = useState(false);
  const handleShareLocation = async () => {
    if (!activeConvId || sharingLocation) return;
    if (!("geolocation" in navigator)) {
      toast("This browser cannot share a location.", { tone: "error" });
      return;
    }
    const ok = await confirm({
      title: "Share your current location?",
      message: `Everyone in ${activeConversation?.name || "this chat"} will see where you are now on a map.`,
      confirmLabel: "Share location",
    });
    if (!ok) return;
    const convId = activeConvId;
    setSharingLocation(true);
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 })
      );
      const location = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracyM: Math.round(pos.coords.accuracy || 0) || undefined };
      const res = await fetch("/api/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: convId, location }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.message) throw new Error(data.error || "Could not share your location.");
      if (convId === activeConvId) {
        isUserScrolledUpRef.current = false;
        setShowScrollBottomBtn(false);
        setMessages((prev) => [...prev, data.message]);
        setTimeout(() => scrollToBottom(true), 40);
      }
      loadConversations();
    } catch (e) {
      const geo = e as GeolocationPositionError;
      const msg =
        geo && typeof geo.code === "number"
          ? geo.code === 1
            ? "Location is blocked. Allow location for this site in your browser settings."
            : "Could not find your location. Try again outside or with GPS on."
          : (e as Error).message;
      toast(msg, { tone: "error" });
    } finally {
      setSharingLocation(false);
    }
  };
  const {
    isCreatePollOpen,
    setIsCreatePollOpen,
    pollQuestion,
    setPollQuestion,
    pollOptions,
    setPollOptions,
    pollAllowMultiple,
    setPollAllowMultiple,
    handleCreatePoll,
    handleVotePoll,
  } = useChatPolls({
    activeConvId,
    currentUser,
    setMessages,
    onOwnMessageAppended: () => {
      isUserScrolledUpRef.current = false;
      setShowScrollBottomBtn(false);
    },
    scrollToBottom,
    loadConversations,
  });

  const handleMediaSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setInputMessage((prev) => (prev ? `${prev} [Attachment: ${file.name}]` : `[Attachment: ${file.name}]`));
    e.target.value = "";
    inputRef.current?.focus();
  };

  const handleReaction = async (messageId: string, emoji: string) => {
    try {
      // Optimistic update
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== messageId) return m;
          const reactions = [...(m.reactions || [])];
          const existIdx = reactions.findIndex((r) => r.emoji === emoji);
          const uid = currentUser?.id || "usr_guest";
          if (existIdx >= 0) {
            const r = { ...reactions[existIdx] };
            if (r.userIds.includes(uid)) {
              r.userIds = r.userIds.filter((id) => id !== uid);
              r.count = r.userIds.length;
              if (r.count === 0) reactions.splice(existIdx, 1);
              else reactions[existIdx] = r;
            } else {
              r.userIds = [...r.userIds, uid];
              r.count = r.userIds.length;
              reactions[existIdx] = r;
            }
          } else {
            reactions.push({ emoji, count: 1, userIds: [uid] });
          }
          return { ...m, reactions };
        })
      );

      await fetch("/api/chat/reactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId, emoji, userId: currentUser?.id }),
      });
    } catch (err) {
      console.error("Failed to toggle reaction:", err);
    }
  };

  const handleDeleteMessage = async (msgId: string) => {
    try {
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
      await fetch(`/api/chat/messages?messageId=${msgId}`, {
        method: "DELETE",
      });
    } catch (err) {
      console.error("Failed to delete message:", err);
    }
  };

  const handleSaveEditMessage = async (msgId: string) => {
    if (!editingMessageText.trim()) return;
    try {
      const newText = editingMessageText.trim();
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, text: newText, isEdited: true } : m))
      );
      setEditingMessageId(null);
      setEditingMessageText("");

      await fetch("/api/chat/messages", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messageId: msgId,
          text: newText,
          userId: currentUser?.id,
        }),
      });
    } catch (err) {
      console.error("Failed to edit message:", err);
    }
  };

  // Handle typing & mention triggers
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setInputMessage(val);

    // Check if user is typing a mention
    const lastAtIdx = val.lastIndexOf("@");
    if (lastAtIdx !== -1 && lastAtIdx >= val.length - 20) {
      const query = val.substring(lastAtIdx + 1);
      if (!query.includes(" ")) {
        setIsMentionOpen(true);
        setMentionQuery(query.toLowerCase());
        return;
      }
    }
    setIsMentionOpen(false);
  };

  // The @ button types "@" (with a space before it when needed) and opens the role list, like typing @.
  const startMention = () => {
    setInputMessage((prev) => (prev && !/\s$/.test(prev) ? `${prev} @` : `${prev}@`));
    setMentionQuery("");
    setIsMentionOpen(true);
    inputRef.current?.focus();
  };
  const insertMention = (tag: string) => {
    const lastAtIdx = inputMessage.lastIndexOf("@");
    if (lastAtIdx === -1) {
      setInputMessage((prev) => prev + tag + " ");
    } else {
      const before = inputMessage.substring(0, lastAtIdx);
      setInputMessage(before + tag + " ");
    }
    setIsMentionOpen(false);
    inputRef.current?.focus();
  };

  // Filter conversations matching search query and active tab filter
  const filteredConversations = conversations.filter((c) => {
    // Tab filter
    if (activeFilter === "unread" && (c.unreadCount || 0) <= 0) return false;
    if (activeFilter === "favorites" && !(userSettings?.favorites || []).includes(c.id)) return false;
    if (activeFilter === "groups" && c.type !== "GROUP" && c.category === "direct") return false;

    // Search query
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      Boolean(c.description && c.description.toLowerCase().includes(q)) ||
      Boolean(c.lastMessage?.text && c.lastMessage.text.toLowerCase().includes(q))
    );
  });

  const activeConversation = conversations.find((c) => c.id === activeConvId);

  const openSettings = (section: SettingsSection = "main") => {
    setLeftView("settings");
    setActiveSettingSection(section);
  };

  const confirmDeleteMessage = async (msg: ChatMessage, isMe: boolean) => {
    const ok = await confirm({
      title: isMe ? "Delete this message?" : "Delete this message for you?",
      message: msg.text.length > 120 ? `${msg.text.slice(0, 120)}…` : msg.text,
      confirmLabel: "Delete",
      destructive: true,
    });
    if (ok) await handleDeleteMessage(msg.id);
  };

  const myId = currentUser?.id || "usr_guest";

  return (
    <div className="flex-1 min-h-0 flex flex-col w-full h-full bg-card md:border-x border-border overflow-hidden relative">
      <div className="flex-1 min-h-0 flex w-full h-full overflow-hidden">
        {/* Left column: chat list or settings */}
        <div
          className={`w-full md:w-[360px] lg:w-[400px] shrink-0 md:border-r border-border flex-col h-full min-h-0 bg-card ${
            activeConvId ? "hidden md:flex" : "flex"
          }`}
        >
          {leftView === "messages" && (
            <>
              {busNotice && !busNoticeHidden && busNotice.left.length > 0 && (
                <Alert
                  tone="info"
                  className="m-3 mb-0"
                  title={busNotice.joined.length ? `You now ride Bus ${busNotice.joined.join(", ")}` : "Your bus changed"}
                  action={
                    <IconButton
                      label="Dismiss"
                      icon={<X className="w-4 h-4" />}
                      onClick={() => {
                        localStorage.setItem("chat:busNotice:seen", busNotice.at);
                        setBusNoticeHidden(true);
                      }}
                    />
                  }
                >
                  So you left the Bus {busNotice.left.join(", ")} group.
                </Alert>
              )}
              <ChatConversationList
                conversations={conversations}
                filtered={filteredConversations}
                activeConvId={activeConvId}
                loading={loadingConversations}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                activeFilter={activeFilter}
                onFilterChange={setActiveFilter}
                onSelect={(conv) => {
                  setActiveConvId(conv.id);
                  router.push(`/chat?c=${conv.id}`, { scroll: false });
                }}
                onOpenSettings={() => openSettings("main")}
              />
              <MobileBottomNav
                unreadCount={conversations.reduce((acc, c) => acc + (c.unreadCount || 0), 0)}
                onOpenSettings={() => openSettings("main")}
              />
            </>
          )}

          {leftView === "settings" && (
            <ChatSettingsColumn
              section={activeSettingSection}
              onSelectSection={setActiveSettingSection}
              onExit={() => setLeftView("messages")}
              currentUser={currentUser}
              userSettings={userSettings}
              onSaveProfile={handleSaveProfile}
              onUpdateSettings={handleUpdateSettings}
              onAddTemplate={handleAddTemplate}
              onDeleteTemplate={handleDeleteTemplate}
            />
          )}
        </div>

        {/* Right column: open conversation */}
        <section
          aria-label={activeConversation ? `Chat: ${activeConversation.name}` : "Chat"}
          className={`flex-1 min-w-0 min-h-0 flex-col h-full bg-background relative ${activeConvId ? "flex" : "hidden md:flex"}`}
        >
          {activeConversation ? (
            <>
              <ChatThreadHeader
                conversation={activeConversation}
                onBack={() => {
                  setActiveConvId(null);
                  router.push("/chat", { scroll: false });
                }}
                onOpenDetails={() => setIsDetailsOpen(true)}
                searchOpen={inChatSearchOpen}
                onToggleSearch={() => setInChatSearchOpen(!inChatSearchOpen)}
                searchQuery={inChatSearchQuery}
                onSearchChange={setInChatSearchQuery}
                onCloseSearch={() => {
                  setInChatSearchOpen(false);
                  setInChatSearchQuery("");
                }}
              />

              {isDetailsOpen && activeConversation && (
                <GroupDetailsModal
                  isOpen={isDetailsOpen}
                  onClose={() => setIsDetailsOpen(false)}
                  conversation={activeConversation}
                  messages={messages || []}
                  currentUserRole={currentUser?.role}
                  onClearChat={() => setMessages([])}
                />
              )}

              <div
                ref={messagesContainerRef}
                onScroll={handleContainerScroll}
                className="flex-1 min-h-0 overflow-y-auto px-3 py-4 sm:p-6 overscroll-contain"
                aria-busy={loadingMessages}
              >
                {loadingMessages && messages.length === 0 ? (
                  <div className="space-y-4">
                    <Skeleton className="h-12 w-2/3" />
                    <Skeleton className="h-12 w-1/2 ml-auto" />
                    <Skeleton className="h-16 w-3/4" />
                  </div>
                ) : messages.length === 0 ? (
                  <EmptyState icon={<MessageSquare className="w-6 h-6" />} title="No messages yet">
                    Say hello to start the conversation.
                  </EmptyState>
                ) : (
                  <ol aria-label="Messages" aria-live="polite" aria-relevant="additions">
                    {messages.map((msg, index) => {
                      // Mine only by account id (the server marks it from the session); never by name.
                      const isMe = msg.mine ?? (Boolean(currentUser?.id) && msg.senderId === currentUser?.id);
                      const prev = messages[index - 1];
                      const newDay = !prev || chatDayKey(prev.createdAt) !== chatDayKey(msg.createdAt);
                      const daySeparator = newDay ? (
                        <li className="flex justify-center my-3">
                          <span className="px-3 py-1 rounded-full text-xs font-medium text-muted-foreground bg-subtle">{formatChatDateHeader(msg.createdAt)}</span>
                        </li>
                      ) : null;
                      if (msg.senderId === "system") {
                        return (
                          <React.Fragment key={msg.id || index}>
                            {daySeparator}
                            <li className="flex justify-center my-2">
                              <span className="max-w-[85%] px-3 py-1.5 rounded-xl text-xs text-center text-muted-foreground bg-subtle">{msg.text}</span>
                            </li>
                          </React.Fragment>
                        );
                      }
                      return (
                        <React.Fragment key={msg.id || index}>
                        {daySeparator}
                        <ChatMessageBubble
                          firstInRun={newDay || startsRun(prev?.senderId === "system" ? undefined : prev, msg)}
                          groupChat={activeConversation.type !== "DIRECT"}
                          msg={msg}
                          isMe={Boolean(isMe)}
                          currentUserId={myId}
                          isEditing={editingMessageId === msg.id}
                          editingText={editingMessageText}
                          onEditingTextChange={setEditingMessageText}
                          onCancelEdit={() => setEditingMessageId(null)}
                          onSaveEdit={() => handleSaveEditMessage(msg.id)}
                          onStartEdit={() => {
                            setEditingMessageId(msg.id);
                            setEditingMessageText(msg.text);
                          }}
                          onVote={(optionId) => handleVotePoll(msg.id, optionId)}
                          onReact={(emoji) => {
                            handleReaction(msg.id, emoji);
                            setActiveMessageMenuId(null);
                          }}
                          menuOpen={activeMessageMenuId === msg.id}
                          onToggleMenu={() => setActiveMessageMenuId(activeMessageMenuId === msg.id ? null : msg.id)}
                          onCloseMenu={() => setActiveMessageMenuId(null)}
                          onReply={() => {
                            setReplyingTo({ id: msg.id, senderName: msg.senderName, text: msg.text });
                            setActiveMessageMenuId(null);
                            inputRef.current?.focus();
                          }}
                          onCopy={() => {
                            navigator.clipboard.writeText(msg.text);
                            setActiveMessageMenuId(null);
                            toast("Message copied.", { tone: "success" });
                          }}
                          onDelete={() => {
                            setActiveMessageMenuId(null);
                            void confirmDeleteMessage(msg, Boolean(isMe));
                          }}
                        />
                        </React.Fragment>
                      );
                    })}
                  </ol>
                )}
                <div className="h-2 w-full" />
              </div>

              {showScrollBottomBtn && (
                <IconButton
                  label="Jump to latest message"
                  variant="secondary"
                  icon={<ChevronDown className="w-5 h-5" />}
                  onClick={() => {
                    isUserScrolledUpRef.current = false;
                    setShowScrollBottomBtn(false);
                    scrollToBottom(true);
                  }}
                  className="absolute bottom-[calc(env(safe-area-inset-bottom)+5rem)] right-4 z-20 rounded-full shadow-lg"
                />
              )}

              <ChatComposer
                inputRef={inputRef}
                fileInputRef={fileInputRef}
                value={inputMessage}
                onChange={handleInputChange}
                onSend={handleSendMessage}
                replyingTo={replyingTo}
                onCancelReply={() => setReplyingTo(null)}
                isMentionOpen={isMentionOpen}
                mentionQuery={mentionQuery}
                onInsertMention={insertMention}
                onStartMention={startMention}
                onShareLocation={handleShareLocation}
                sharingLocation={sharingLocation}
                isTemplatesOpen={isTemplatesOpen}
                onToggleTemplates={() => setIsTemplatesOpen(!isTemplatesOpen)}
                onCloseTemplates={() => setIsTemplatesOpen(false)}
                onManageTemplates={() => {
                  setIsTemplatesOpen(false);
                  openSettings("templates");
                }}
                templates={userSettings?.templates || []}
                quickReplies={userSettings?.quickReplies || []}
                isAttachmentOpen={isAttachmentOpen}
                onToggleAttachment={() => setIsAttachmentOpen(!isAttachmentOpen)}
                onCloseAttachment={() => setIsAttachmentOpen(false)}
                onOpenPoll={() => setIsCreatePollOpen(true)}
                onMediaSelect={handleMediaSelect}
              />
            </>
          ) : (
            activeConvId && !loadingConversations ? (
              <NotInChat
                convId={activeConvId}
                currentBuses={conversations.filter((c) => c.category === "bus").slice(0, 3)}
                onOpen={(id) => {
                  setActiveConvId(id);
                  router.push(`/chat?c=${id}`, { scroll: false });
                }}
                onBack={() => {
                  setActiveConvId(null);
                  router.push("/chat", { scroll: false });
                }}
              />
            ) : (
              <EmptyState icon={<MessageSquare className="w-6 h-6" />} title="Pick a chat" className="my-auto">
                Choose a chat from the list to message students, teachers or the transport office.
              </EmptyState>
            )
          )}
        </section>
      </div>

      <ChatPollSheet
        open={isCreatePollOpen}
        onClose={() => setIsCreatePollOpen(false)}
        question={pollQuestion}
        onQuestionChange={setPollQuestion}
        options={pollOptions}
        onOptionsChange={setPollOptions}
        allowMultiple={pollAllowMultiple}
        onAllowMultipleChange={setPollAllowMultiple}
        onCreate={handleCreatePoll}
      />
    </div>
  );
}

/** Opened a chat the person is not in (an old link, or the bus they no longer ride). */
function NotInChat({
  convId,
  currentBuses,
  onOpen,
  onBack,
}: {
  convId: string;
  currentBuses: ChatConversation[];
  onOpen: (id: string) => void;
  onBack: () => void;
}) {
  const oldBus = convId.startsWith("bus-") ? convId.slice(4) : null;
  return (
    <EmptyState
      icon={<MessageSquare className="w-6 h-6" />}
      title={oldBus ? `You are no longer in Bus ${oldBus}` : "This chat is not available"}
      className="my-auto"
      action={
        <div className="flex flex-col sm:flex-row gap-2">
          {oldBus &&
            currentBuses.map((b) => (
              <Button key={b.id} onClick={() => onOpen(b.id)}>
                Open {b.name}
              </Button>
            ))}
          <Button variant="secondary" onClick={onBack}>
            Back to chats
          </Button>
        </div>
      }
    >
      {oldBus
        ? currentBuses.length
          ? `You ride ${currentBuses.map((b) => b.name).join(" and ")} now, so you left the Bus ${oldBus} group.`
          : `You do not ride Bus ${oldBus} any more, so you left its group.`
        : "You are not a member of this chat."}
    </EmptyState>
  );
}

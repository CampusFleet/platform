"use client";

import React, { useState } from "react";
import { createMessageId } from "@/lib/id";
import type { ChatMessage, ChatPoll } from "@/types/chat";

/**
 * Poll creation and voting for ChatPortalView (moved out unchanged: same requests to
 * /api/chat/messages and /api/chat/polls, same optimistic updates).
 */
export function useChatPolls({
  activeConvId,
  currentUser,
  setMessages,
  onOwnMessageAppended,
  scrollToBottom,
  loadConversations,
}: {
  activeConvId: string | null;
  currentUser: any;
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  onOwnMessageAppended: () => void;
  scrollToBottom: (smooth?: boolean) => void;
  loadConversations: () => void | Promise<void>;
}) {
  const [isCreatePollOpen, setIsCreatePollOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState<string[]>(["", ""]);
  const [pollAllowMultiple, setPollAllowMultiple] = useState(false);

  const handleSendPoll = async (poll: ChatPoll) => {
    if (!activeConvId) return;

    const tempId = createMessageId();
    const optimisticMsg: ChatMessage = {
      id: tempId,
      conversationId: activeConvId,
      senderId: currentUser?.id || "usr_guest",
      mine: true,
      senderName: currentUser?.fullName || currentUser?.email?.split("@")[0] || "Me",
      senderRole: currentUser?.role || "student",
      text: `📊 Poll: ${poll.question}`,
      poll,
      createdAt: new Date().toISOString(),
      reactions: [],
    };

    onOwnMessageAppended();
    setMessages((prev) => [...prev, optimisticMsg]);
    setTimeout(() => scrollToBottom(true), 40);

    try {
      const res = await fetch("/api/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: activeConvId,
          text: `📊 Poll: ${poll.question}`,
          poll,
          senderId: currentUser?.id,
          senderName: currentUser?.fullName || currentUser?.email?.split("@")[0] || "Me",
          senderRole: currentUser?.role || "student",
        }),
      });
      const data = await res.json();
      if (data.success && data.message) {
        setMessages((prev) => prev.map((m) => (m.id === tempId ? data.message : m)));
        loadConversations();
      }
    } catch (err) {
      console.error("Failed to send poll:", err);
    }
  };

  const handleCreatePoll = async () => {
    if (!pollQuestion.trim() || !activeConvId) return;
    const cleanOptions = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (cleanOptions.length < 2) return;

    const pollData: ChatPoll = {
      question: pollQuestion.trim(),
      options: cleanOptions.map((text, i) => ({
        id: `opt-${Date.now()}-${i}`,
        text,
        votes: 0,
        voterIds: [],
      })),
      allowMultiple: pollAllowMultiple,
      totalVotes: 0,
    };

    setIsCreatePollOpen(false);
    setPollQuestion("");
    setPollOptions(["", ""]);
    setPollAllowMultiple(false);

    await handleSendPoll(pollData);
  };

  const handleVotePoll = async (messageId: string, optionId: string) => {
    const uid = currentUser?.id || "usr_guest";

    // 1. Optimistic UI update
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || !m.poll) return m;
        const currentPoll = m.poll;
        const allowMultiple = Boolean(currentPoll.allowMultiple);

        const updatedOptions = currentPoll.options.map((opt) => {
          let voterIds = [...(opt.voterIds || [])];

          if (opt.id === optionId) {
            // Toggle
            if (voterIds.includes(uid)) {
              voterIds = voterIds.filter((id) => id !== uid);
            } else {
              voterIds.push(uid);
            }
          } else if (!allowMultiple) {
            // Single choice: remove user from any other option
            voterIds = voterIds.filter((id) => id !== uid);
          }

          return {
            ...opt,
            voterIds,
            votes: voterIds.length,
          };
        });

        // Recalculate unique total voters
        const uniqueVoters = new Set<string>();
        updatedOptions.forEach((o) => (o.voterIds || []).forEach((id) => uniqueVoters.add(id)));

        return {
          ...m,
          poll: {
            ...currentPoll,
            options: updatedOptions,
            totalVotes: uniqueVoters.size,
          },
        };
      })
    );

    // 2. Save on the server
    try {
      const res = await fetch("/api/chat/polls", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId, optionId, userId: uid }),
      });
      const data = await res.json();
      if (data.success && data.poll) {
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, poll: data.poll } : m))
        );
      }
    } catch (err) {
      console.error("Failed to vote in poll:", err);
    }
  };

  return {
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
  };
}

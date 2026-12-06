"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  CornerUpLeft,
  Share2,
  CheckSquare,
  Pin,
  Star,
  Copy,
  Trash2,
  Pencil,
} from "lucide-react";

export const EMOJI_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

interface MessageActionsMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onForward?: () => void;
  onSelect?: () => void;
  onPin?: () => void;
  onStar?: () => void;
  onCopy: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  isMe?: boolean;
}

export function MessageActionsMenu({
  isOpen,
  onClose,
  onReact,
  onReply,
  onForward,
  onSelect,
  onPin,
  onStar,
  onCopy,
  onEdit,
  onDelete,
  isMe = false,
}: MessageActionsMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [openUpward, setOpenUpward] = useState(false);
  const [alignRight, setAlignRight] = useState(isMe);

  useEffect(() => {
    setAlignRight(Boolean(isMe));
  }, [isMe]);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };

    if (isOpen) {
      document.addEventListener("mousedown", handleOutsideClick);
      document.addEventListener("keydown", handleKey);
      requestAnimationFrame(() => menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus());

      // Measure layout on next frame to prevent overflow
      requestAnimationFrame(() => {
        if (menuRef.current) {
          const rect = menuRef.current.getBoundingClientRect();
          const vh = window.innerHeight;
          const vw = window.innerWidth;

          // Flip upward if near bottom of screen
          if (rect.bottom > vh - 90 && rect.top > 250) {
            setOpenUpward(true);
          } else {
            setOpenUpward(false);
          }

          // Force left or right alignment to prevent screen edge overflow
          if (rect.left < 8) {
            setAlignRight(false);
          } else if (rect.right > vw - 8) {
            setAlignRight(true);
          }
        }
      });
    }
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  // Actions without a handler are hidden: they would only close the menu.
  const items: { key: string; label: string; Icon: typeof Copy; run?: () => void; danger?: boolean }[] = [
    { key: "reply", label: "Reply", Icon: CornerUpLeft, run: onReply },
    { key: "forward", label: "Forward", Icon: Share2, run: onForward },
    { key: "select", label: "Select", Icon: CheckSquare, run: onSelect },
    { key: "pin", label: "Pin message", Icon: Pin, run: onPin },
    { key: "star", label: "Star message", Icon: Star, run: onStar },
    { key: "copy", label: "Copy text", Icon: Copy, run: onCopy },
    { key: "edit", label: "Edit", Icon: Pencil, run: onEdit },
    { key: "delete", label: isMe ? "Delete" : "Delete for me", Icon: Trash2, run: onDelete, danger: true },
  ];

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Message actions"
      className={`absolute ${alignRight ? "right-0" : "left-0"} ${
        openUpward ? "bottom-full mb-1.5" : "top-full mt-1.5"
      } z-50 w-60 max-w-[calc(100vw-2rem)] bg-card rounded-2xl shadow-lg border border-border p-1.5 text-left select-none`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="grid grid-cols-6 gap-0.5 pb-1.5 mb-1 border-b border-border" role="group" aria-label="Reactions">
        {EMOJI_REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            role="menuitem"
            aria-label={`React ${emoji}`}
            onClick={() => {
              onReact(emoji);
              onClose();
            }}
            className="h-11 rounded-xl text-lg hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {emoji}
          </button>
        ))}
      </div>

      <div className="space-y-0.5">
        {items
          .filter((it) => it.run)
          .map((it) => (
            <button
              key={it.key}
              type="button"
              role="menuitem"
              onClick={() => {
                it.run?.();
                onClose();
              }}
              className={`w-full flex items-center gap-3 h-11 px-3 rounded-xl text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                it.danger ? "text-danger hover:bg-danger-soft" : "text-foreground hover:bg-subtle"
              }`}
            >
              <it.Icon aria-hidden className={`w-4 h-4 ${it.danger ? "" : "text-muted-foreground"}`} />
              <span>{it.label}</span>
            </button>
          ))}
      </div>
    </div>
  );
}

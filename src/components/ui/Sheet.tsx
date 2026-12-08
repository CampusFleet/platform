"use client";
import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "./cn";

/** Open sheets, newest last: only the top one reacts to Escape / Tab (stacked sheets close one at a time). */
const openStack: symbol[] = [];

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Dialog that is a bottom sheet on phones and a centred card on larger screens (WAI-ARIA dialog pattern):
 * labelled by its title, Escape closes, focus moves in on open, Tab stays inside, focus returns on close.
 * Height is capped to the dynamic viewport and the body scrolls; respects the safe area.
 * Rendered into document.body (portal): a parent with backdrop-filter or transform (e.g. the app
 * header) would otherwise become the containing block of `fixed` and squeeze the sheet into it.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  className,
  role = "dialog",
}: {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  role?: "dialog" | "alertdialog";
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const returnTo = document.activeElement as HTMLElement | null;
    const me = Symbol("sheet");
    openStack.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (openStack[openStack.length - 1] !== me) return;
      // A coach-mark tour running over the sheet owns Escape and Tab (its popover lives outside the panel).
      if (document.body.classList.contains("driver-active") || (e.target as HTMLElement | null)?.closest?.(".driver-popover")) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !panel.current) return;
      const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const prev = openStack.length > 1 ? "hidden" : document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Move focus inside: an element with autoFocus wins, else the first control, else the panel.
    requestAnimationFrame(() => {
      const p = panel.current;
      if (!p || p.contains(document.activeElement)) return;
      (p.querySelector<HTMLElement>("[autofocus]") ?? p.querySelector<HTMLElement>(FOCUSABLE) ?? p).focus();
    });
    return () => {
      openStack.splice(openStack.indexOf(me), 1);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = openStack.length > 0 ? "hidden" : prev === "hidden" ? "" : prev;
      returnTo?.focus?.();
    };
  }, [open]);

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!open || !mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 sm:p-4 animate-in fade-in duration-150" onClick={onClose}>
      <div
        ref={panel}
        role={role}
        aria-modal="true"
        aria-labelledby={title !== undefined ? titleId : undefined}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "w-full sm:max-w-md max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-card border border-border shadow-lg outline-none animate-in slide-in-from-bottom sm:zoom-in-95 duration-200",
          className
        )}
      >
        {title !== undefined && (
          <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3 border-b border-border">
            <h2 id={titleId} className="text-base font-semibold text-foreground min-w-0 truncate">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-10 h-10 -mr-2 rounded-xl inline-flex items-center justify-center text-muted-foreground hover:bg-subtle shrink-0"
            >
              <X aria-hidden className="w-5 h-5" />
            </button>
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+1rem)] border-t border-border">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

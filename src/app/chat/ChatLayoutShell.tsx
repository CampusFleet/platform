"use client";

import React, { Suspense, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";

/**
 * Chat page frame, built to behave like a messaging app on a phone:
 * - the frame is exactly the visible screen and the page itself never scrolls (only the message list does);
 * - when the keyboard opens, the frame shrinks to the space above it (Android: viewport
 *   interactive-widget=resizes-content in ./layout.tsx; iOS ignores that, so the frame follows
 *   window.visualViewport), the chat header stays at the top and the composer sits on the keyboard;
 * - with a chat open on a phone, the app header is hidden: the chat's own header (back, name) is the only bar.
 * The server layout (./layout.tsx) adds the student menu data.
 */
export default function ChatLayoutShell({ children }: { children: React.ReactNode }) {
  const frame = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prev = { htmlOverflow: html.style.overflow, bodyOverflow: body.style.overflow, overscroll: body.style.overscrollBehavior };
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";

    const vv = window.visualViewport;
    const fit = () => {
      const el = frame.current;
      if (!el || !vv) return;
      // Only when the visible area is smaller than the layout (keyboard open where the browser does not resize).
      const shrunk = vv.height < window.innerHeight - 1;
      el.style.height = shrunk ? `${vv.height}px` : "";
      el.style.top = shrunk ? `${vv.offsetTop}px` : "";
      // iOS scrolls the page to show the focused input; put it back so the header stays on screen.
      if (window.scrollY !== 0) window.scrollTo(0, 0);
    };
    vv?.addEventListener("resize", fit);
    vv?.addEventListener("scroll", fit);
    fit();
    return () => {
      vv?.removeEventListener("resize", fit);
      vv?.removeEventListener("scroll", fit);
      html.style.overflow = prev.htmlOverflow;
      body.style.overflow = prev.bodyOverflow;
      body.style.overscrollBehavior = prev.overscroll;
    };
  }, []);

  return (
    <div ref={frame} className="fixed inset-x-0 top-0 h-dvh max-h-dvh w-full bg-background text-foreground flex flex-col overflow-hidden overscroll-none">
      <Suspense fallback={<AppHeader />}>
        <AppHeaderSlot />
      </Suspense>
      <main id="main" className="flex-1 min-h-0 w-full max-w-7xl mx-auto flex flex-col overflow-hidden">
        {children}
      </main>
    </div>
  );
}

function AppHeader({ className = "" }: { className?: string }) {
  return (
    <div className={`flex-shrink-0 ${className}`}>
      <UnifiedAppHeader portalTitle="Messages" portalSubtitle="Chats and bus updates" navLinks={[]} />
    </div>
  );
}

/** Chat open (?c=) on a phone: no app header, the chat header takes its place. */
function AppHeaderSlot() {
  const open = Boolean(useSearchParams().get("c"));
  return <AppHeader className={open ? "hidden md:block" : ""} />;
}

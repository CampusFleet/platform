"use client";

import React from "react";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
/** Chat page frame: app header + full-height main (the server layout adds the student menu data). */
export default function ChatLayoutShell({ children }: { children: React.ReactNode }) {

  return (
    <div className="fixed inset-0 h-dvh max-h-dvh w-full bg-background text-foreground flex flex-col overflow-hidden">
      {/* Universal Sleek Header across all viewports */}
      <div className="flex-shrink-0">
        <UnifiedAppHeader
          portalTitle="Messages"
          portalSubtitle="Chats and bus updates"
          navLinks={[]}
        />
      </div>
      <main id="main" className="flex-1 min-h-0 w-full max-w-7xl mx-auto flex flex-col overflow-hidden">
        {children}
      </main>
    </div>
  );
}

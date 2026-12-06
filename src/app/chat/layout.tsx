"use client";

import React from "react";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { usePathname } from "next/navigation";

export default function ChatLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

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

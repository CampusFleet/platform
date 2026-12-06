"use client";

import React, { Suspense } from "react";
import { ChatPortalView } from "@/components/chat/ChatPortalView";


// Session/DB access: render per request.
export const dynamic = "force-dynamic";
export default function ChatPage() {
  return (
    <Suspense
      fallback={
        <div role="status" className="flex-1 flex items-center justify-center p-12 text-sm text-muted-foreground">
          Loading chats…
        </div>
      }
    >
      <ChatPortalView />
    </Suspense>
  );
}

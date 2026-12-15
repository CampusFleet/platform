import React from "react";
import type { Viewport } from "next";
import { getSession } from "@/lib/jwt";
import { getStudentAccess } from "@/lib/student-access";
import { StudentNavProvider } from "@/components/common/StudentNavContext";
import ChatLayoutShell from "./ChatLayoutShell";
/** Android: the keyboard shrinks the page (dvh) instead of covering it, so the composer sits on the keyboard
 *  and the chat header stays at the top (iOS is handled in ChatLayoutShell). Only for chat. */
export const viewport: Viewport = { interactiveWidget: "resizes-content" };

/** Chat is outside the portal layout, so it reads the student's menu data here (wallet offered → Wallet in the menu). */
export default async function ChatLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  const walletEnabled = session?.role === "student" ? (await getStudentAccess(session.userId)).walletEnabled : false;
  return (
    <StudentNavProvider walletEnabled={walletEnabled}>
      <ChatLayoutShell>{children}</ChatLayoutShell>
    </StudentNavProvider>
  );
}

import React from "react";
import { getSession } from "@/lib/jwt";
import { getStudentAccess } from "@/lib/student-access";
import { StudentNavProvider } from "@/components/common/StudentNavContext";
import ChatLayoutShell from "./ChatLayoutShell";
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

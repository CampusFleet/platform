"use client";
import React, { createContext, useContext } from "react";
/**
 * Student menu data from the server (src/lib/student-access.ts) for pages outside the portal layout (chat).
 * walletEnabled: the campus offers pay per trip, so the menu shows "Wallet" next to "Pass & Fees".
 */
const StudentNavContext = createContext<{ walletEnabled: boolean } | null>(null);
export function StudentNavProvider({ walletEnabled, children }: { walletEnabled: boolean; children: React.ReactNode }) {
  return <StudentNavContext.Provider value={{ walletEnabled }}>{children}</StudentNavContext.Provider>;
}
export function useStudentNav() {
  return useContext(StudentNavContext);
}

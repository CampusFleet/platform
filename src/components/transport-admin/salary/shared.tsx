"use client";

import React from "react";
import { Badge } from "@/components/ui";
import type { StaffPayrollRecord } from "../StaffSalaryManagementView";

/** "₹12,000" for a number; "Not set" when missing. Never substitute a default amount. */
export function inr(n: unknown): string {
  if (n === null || n === undefined || n === "") return "Not set";
  const v = Number(n);
  return Number.isNaN(v) ? "Not set" : `₹${v.toLocaleString("en-IN")}`;
}

const ROLE_LABELS: Record<string, string> = {
  driver: "Driver",
  conductor: "Conductor",
  transport_manager: "Transport manager",
  transport_admin: "Transport admin",
};

export function roleLabel(role?: string): string {
  if (!role) return "Not set";
  const key = role.toLowerCase();
  if (ROLE_LABELS[key]) return ROLE_LABELS[key];
  const s = key.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const FREQ_LABELS: Record<string, string> = { MONTHLY: "Monthly", WEEKLY: "Weekly", DAILY: "Daily" };
export const freqLabel = (f?: string) => (f ? FREQ_LABELS[f] ?? f : "Not set");

export function RoleBadge({ role }: { role: string }) {
  const tone = role === "driver" ? "amber" : role === "conductor" ? "blue" : "neutral";
  return <Badge tone={tone}>{roleLabel(role)}</Badge>;
}

export function StaffAvatar({ staff, size = "md" }: { staff: StaffPayrollRecord; size?: "sm" | "md" | "lg" }) {
  const box = size === "lg" ? "w-14 h-14 text-lg" : size === "sm" ? "w-9 h-9 text-xs" : "w-11 h-11 text-sm";
  if (staff.photoUrl) {
    return <img src={staff.photoUrl} alt={`Photo of ${staff.fullName}`} className={`${box} rounded-xl object-cover shrink-0 border border-border`} />;
  }
  return (
    <div aria-hidden className={`${box} rounded-xl bg-brand-100 dark:bg-brand-950 text-brand-700 dark:text-brand-300 flex items-center justify-center font-bold shrink-0`}>
      {staff.fullName.charAt(0)}
    </div>
  );
}

/** Masked payout destination, or "Not set" when the staff member has no bank/UPI details on file. */
export function payoutDestination(staff: StaffPayrollRecord, withIfsc = false): string {
  if (staff.payoutMethod === "UPI") return staff.upiIdMasked || "UPI ID not set";
  if (!staff.bankAccountMasked && !staff.bankName) return "Bank account not set";
  const bank = staff.bankName || "Bank not set";
  const ifsc = withIfsc && staff.bankIfsc ? ` (IFSC ${staff.bankIfsc})` : "";
  return `${bank}${ifsc}: ${staff.bankAccountMasked || "account not set"}`;
}

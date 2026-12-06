"use client";

import React from "react";
import { Check, Clock, Sparkles, User, X } from "lucide-react";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { Badge } from "@/components/ui";

/** "₹12,000" from a stored amount, or "Not set" when the value is missing. Never a default fee. */
export function rupees(amount: unknown): string {
  if (amount === null || amount === undefined || amount === "") return "Not set";
  const n = Number(amount);
  return Number.isNaN(n) ? "Not set" : `₹${n.toLocaleString("en-IN")}`;
}

export function FeeStatusBadge({ sub }: { sub: any }) {
  if (sub.status === "PENDING_APPROVAL") return <Badge tone="amber"><Clock aria-hidden className="w-3 h-3" />Waiting for review</Badge>;
  if (sub.auto_detected && sub.status === "APPROVED") return <Badge tone="blue"><Sparkles aria-hidden className="w-3 h-3" />Razorpay verified</Badge>;
  if (sub.status === "APPROVED") return <Badge tone="green"><Check aria-hidden className="w-3 h-3" />Approved</Badge>;
  if (sub.status === "REJECTED") return <Badge tone="red"><X aria-hidden className="w-3 h-3" />Rejected</Badge>;
  if (!sub.status) return <Badge>Not set</Badge>;
  const lower = String(sub.status).replace(/_/g, " ").toLowerCase();
  return <Badge>{lower.charAt(0).toUpperCase() + lower.slice(1)}</Badge>;
}

export function StudentAvatar({ url, name, size = "md" }: { url?: string; name?: string; size?: "md" | "lg" }) {
  const box = size === "lg" ? "w-14 h-14" : "w-11 h-11";
  return (
    <div className={`${box} rounded-xl overflow-hidden bg-subtle border border-border shrink-0 flex items-center justify-center`}>
      {url ? (
        <img src={getSafePhotoUrl(url)} alt={name ? `Photo of ${name}` : "Student photo"} className="w-full h-full object-cover" />
      ) : (
        <User aria-hidden className="w-5 h-5 text-muted-foreground" />
      )}
    </div>
  );
}

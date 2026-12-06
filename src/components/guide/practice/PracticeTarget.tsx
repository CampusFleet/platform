"use client";
import React from "react";
import { cn } from "@/components/ui";

/** Marks the control the coach is pointing at: a visible ring (not colour alone: the coach text names it too). */
export function PracticeTarget({ active = true, children, className }: { active?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("relative rounded-2xl", active && "ring-4 ring-primary/60 ring-offset-2 ring-offset-background motion-safe:animate-[pulse_1.6s_ease-in-out_2]", className)} data-practice-target={active || undefined}>
      {children}
    </div>
  );
}

/** Phone-like frame for a mock screen. */
export function PracticeScreen({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-sm rounded-3xl border border-border bg-background shadow-sm overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 h-12 border-b border-border bg-card">
        <span className="text-sm font-semibold text-foreground truncate">{title}</span>
        <span className="text-xs font-medium text-muted-foreground">Practice</span>
      </div>
      <div className="p-4 space-y-3">{children}</div>
    </div>
  );
}

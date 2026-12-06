"use client";

import React from "react";
import { ArrowLeft } from "lucide-react";
import { IconButton } from "@/components/ui";

/** Back button + title used at the top of every chat settings page. */
export function SettingsHeader({ title, onBack, backLabel = "Back", action }: { title: string; onBack: () => void; backLabel?: string; action?: React.ReactNode }) {
  return (
    <div className="px-2 h-16 flex items-center gap-1 border-b border-border shrink-0">
      <IconButton label={backLabel} icon={<ArrowLeft className="w-5 h-5" />} onClick={onBack} />
      <h2 className="flex-1 min-w-0 text-base font-semibold text-foreground truncate">{title}</h2>
      {action}
    </div>
  );
}

"use client";

import React from "react";
import { ArrowLeft } from "lucide-react";
import { IconButton } from "@/components/ui";

interface OnboardingHeaderProps {
  onBack: () => void;
}

export function OnboardingHeader({ onBack }: OnboardingHeaderProps) {
  return (
    <div className="w-full bg-card/95 backdrop-blur border-b border-border sticky top-0 z-30">
      <div className="max-w-2xl mx-auto px-3 sm:px-6 h-14 flex items-center gap-2 min-w-0">
        <IconButton label="Go back" onClick={onBack} icon={<ArrowLeft className="w-5 h-5" />} className="-ml-2 shrink-0" />
        <div className="min-w-0">
          <h1 className="text-base sm:text-xl font-bold text-foreground truncate">Activate your bus pass</h1>
          <p className="text-xs text-muted-foreground truncate">Details, pickup stop, photo, then payment</p>
        </div>
      </div>
    </div>
  );
}

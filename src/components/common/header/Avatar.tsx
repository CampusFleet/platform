"use client";

import React from "react";
import { User } from "lucide-react";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { cn } from "@/components/ui";

function initialsOf(name: string): string {
  return name
    .split(" ")
    .filter(Boolean)
    .map((n) => n[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

/** Round photo, else initials, else a person icon (never made-up initials). Decorative: the parent control carries the name. */
export function Avatar({ photoUrl, name, className }: { photoUrl?: string | null; name?: string | null; className?: string }) {
  const initials = name ? initialsOf(name) : "";
  return (
    <span aria-hidden className={cn("rounded-full overflow-hidden border border-border bg-subtle flex items-center justify-center shrink-0", className)}>
      {photoUrl ? (
        <img
          src={getSafePhotoUrl(photoUrl)}
          alt=""
          crossOrigin="anonymous"
          referrerPolicy="no-referrer"
          onError={(e) => {
            if (e.currentTarget.src !== photoUrl) e.currentTarget.src = photoUrl;
          }}
          className="w-full h-full object-cover"
        />
      ) : initials ? (
        <span className="w-full h-full bg-brand-100 dark:bg-brand-900 text-brand-800 dark:text-brand-100 flex items-center justify-center text-xs font-semibold select-none">
          {initials}
        </span>
      ) : (
        <User className="w-1/2 h-1/2 text-muted-foreground" />
      )}
    </span>
  );
}

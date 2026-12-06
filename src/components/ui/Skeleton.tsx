import React from "react";
import { cn } from "./cn";

/** Placeholder shaped like the content that is loading. Hidden from screen readers; mark the region aria-busy instead. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-xl bg-subtle", className)} />;
}

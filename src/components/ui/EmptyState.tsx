import React from "react";
import { cn } from "./cn";

/** What happened + what to do next + one action. Never fill an empty screen with sample data. */
export function EmptyState({ icon, title, children, action, className }: { icon?: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("max-w-md mx-auto px-6 py-8 text-center space-y-2", className)}>
      {icon && (
        <div aria-hidden className="mx-auto w-12 h-12 rounded-2xl bg-subtle text-muted-foreground flex items-center justify-center">
          {icon}
        </div>
      )}
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      {children && <div className="text-sm text-muted-foreground">{children}</div>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

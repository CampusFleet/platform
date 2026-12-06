import React from "react";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";
import { cn } from "./cn";

/** Inline banner for page-level status. `danger` is announced immediately (role="alert"); others politely. */
const TONES = {
  info: { box: "bg-info-soft border-info/30", fg: "text-info", Icon: Info },
  success: { box: "bg-success-soft border-success/30", fg: "text-success", Icon: CheckCircle2 },
  warning: { box: "bg-warning-soft border-warning/30", fg: "text-warning", Icon: AlertTriangle },
  danger: { box: "bg-danger-soft border-danger/30", fg: "text-danger", Icon: XCircle },
} as const;

export function Alert({ tone = "info", title, children, action, className }: { tone?: keyof typeof TONES; title?: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  const t = TONES[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("flex items-start gap-3 rounded-xl border p-3 min-w-0", t.box, className)}>
      <t.Icon aria-hidden className={cn("w-5 h-5 shrink-0 mt-0.5", t.fg)} />
      <div className="min-w-0 flex-1 text-sm text-foreground">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cn(title && "mt-0.5", "text-muted-foreground")}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

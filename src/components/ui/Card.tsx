import React from "react";
import { cn } from "./cn";
import { InfoTip } from "./InfoTip";
import { headingLabel, type HeadingInfo } from "./PageHeader";

export function Card({ className, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-2xl bg-card border border-border shadow-sm p-4 sm:p-5 min-w-0", className)} {...rest} />;
}

export function CardHeader({
  title,
  subtitle,
  info,
  action,
  icon,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Longer explanation behind an ⓘ button after the title (design.md 7b). */
  info?: HeadingInfo;
  action?: React.ReactNode;
  icon?: React.ReactNode;
}) {
  const heading = <h2 className={cn("text-base font-semibold text-foreground truncate", info && "min-w-0")}>{title}</h2>;
  return (
    <div className="flex items-start gap-3 min-w-0 mb-3">
      {icon && (
        <div aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-info-soft text-info flex items-center justify-center">
          {icon}
        </div>
      )}
      <div className="min-w-0 flex-1">
        {info ? (
          <div className="flex min-w-0 items-center gap-0.5">
            {heading}
            <InfoTip text={info.text} href={info.href} label={headingLabel(title)} />
          </div>
        ) : (
          heading
        )}
        {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

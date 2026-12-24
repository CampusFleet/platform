import React from "react";
import { cn } from "./cn";
import { InfoTip } from "./InfoTip";
/** Explanation behind an ⓘ button next to a heading (design.md 7b). `href`: "Learn more" (usually guideHref(role)). */
export type HeadingInfo = { text: string; href?: string };
/** Plain text of a heading, for the tip's "About <label>" name. */
export const headingLabel = (title: React.ReactNode): string => (typeof title === "string" || typeof title === "number" ? String(title) : "this section");
/** One per page: the only h1, an optional one-line description and the page's actions. */
export function PageHeader({
  title,
  description,
  info,
  actions,
  back,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Longer explanation behind an ⓘ button after the title. */
  info?: HeadingInfo;
  actions?: React.ReactNode;
  back?: React.ReactNode;
  className?: string;
}) {
  const heading = <h1 className="text-xl sm:text-2xl font-bold text-foreground">{title}</h1>;
  return (
    <header className={cn("space-y-1 min-w-0", className)}>
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {info ? (
            <div className="flex min-w-0 items-center gap-0.5">
              {heading}
              <InfoTip text={info.text} href={info.href} label={headingLabel(title)} />
            </div>
          ) : (
            heading
          )}
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

import React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { PageHeader, cn } from "@/components/ui";
export interface HubModule {
  title: string;
  description: string;
  icon: React.ElementType;
  href: string;
  badge?: string;
  /** Optional classes for the badge; defaults to the brand tint. */
  badgeColor?: string;
}
/** A labelled set of modules, for hubs that group their sections. */
export interface HubGroup {
  label: string;
  modules: HubModule[];
}
interface HubDashboardViewProps {
  title: string;
  subtitle: string;
  /** Ungrouped modules. Use `groups` instead to show labelled sections. */
  modules?: HubModule[];
  groups?: HubGroup[];
  headerRight?: React.ReactNode;
  /** Optional status shown between the header and the modules. */
  summary?: React.ReactNode;
  /** data-tour anchors for a coach-mark tour: the card grid, and the first card. */
  tour?: string;
  firstTour?: string;
}
/** Grid of section links used as the landing page of manager/admin hubs. */
export function HubDashboardView({ title, subtitle, modules, groups, headerRight, summary, tour, firstTour }: HubDashboardViewProps) {
  return (
    <div className="max-w-6xl mx-auto py-6 sm:py-8 px-4 sm:px-6 min-w-0">
      <PageHeader className="mb-6" title={title} description={subtitle} actions={headerRight} />
      {summary && <div className="mb-8">{summary}</div>}
      {groups ? (
        <div className="space-y-6">
          {groups.map((group, gIdx) => (
            <section key={group.label} aria-labelledby={`hub-group-${gIdx}`} className="min-w-0">
              <h2 id={`hub-group-${gIdx}`} className="mb-2 text-sm font-medium text-muted-foreground">
                {group.label}
              </h2>
              <ModuleGrid modules={group.modules} tour={gIdx === 0 ? tour : undefined} firstTour={gIdx === 0 ? firstTour : undefined} />
            </section>
          ))}
        </div>
      ) : (
        <ModuleGrid modules={modules ?? []} tour={tour} firstTour={firstTour} />
      )}
    </div>
  );
}
function ModuleGrid({ modules, tour, firstTour }: { modules: HubModule[]; tour?: string; firstTour?: string }) {
  return (
    <ul data-tour={tour} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {modules.map((mod, idx) => {
        const Icon = mod.icon;
        return (
          <li key={mod.href} className="min-w-0">
            <Link
              href={mod.href}
              data-tour={idx === 0 ? firstTour : undefined}
              className="group flex items-start gap-3 h-full p-5 rounded-2xl bg-card border border-border shadow-sm hover:bg-subtle transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-w-0"
            >
              <span
                aria-hidden
                className="w-10 h-10 shrink-0 rounded-xl bg-subtle border border-border text-muted-foreground group-hover:text-primary flex items-center justify-center transition-colors"
              >
                <Icon className="w-[18px] h-[18px]" strokeWidth={1.75} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 min-w-0">
                  <span className="text-base font-semibold text-foreground truncate">{mod.title}</span>
                  {mod.badge && (
                    <span
                      className={cn(
                        "inline-flex items-center h-6 px-2 rounded-full border text-xs font-medium whitespace-nowrap shrink-0",
                        mod.badgeColor || "bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-brand-300 border-brand-200 dark:border-brand-800"
                      )}
                    >
                      {mod.badge}
                    </span>
                  )}
                </span>
                <span className="block text-sm text-muted-foreground mt-1">{mod.description}</span>
              </span>
              <ChevronRight aria-hidden className="w-4 h-4 mt-1 shrink-0 text-muted-foreground group-hover:text-foreground transition-colors" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

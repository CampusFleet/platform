"use client";

import React from "react";
import { ArrowRight, Building2, Check } from "lucide-react";
import type { Campus, RestZone, Route, Student } from "@/lib/types";
import { Badge, cn } from "@/components/ui";

/** Campus picker cards for the corridor studio. Selecting a card only changes the selected campus. */
export function CorridorsCampusList({
  campuses,
  routes,
  commuterStudents,
  restZones = [],
  selectedCampusId,
  onSelect,
}: {
  campuses: Campus[];
  routes: Route[];
  commuterStudents: Student[];
  /** Overnight depots (rest_zones); the card names the campus's own. */
  restZones?: RestZone[];
  selectedCampusId: string;
  onSelect: (id: string) => void;
}) {
  const setSelectedCampusId = onSelect;
  return (
      <section aria-labelledby="campus-hubs-title" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0">
            <h2 id="campus-hubs-title" className="text-base font-semibold text-foreground flex items-center gap-2">
              <Building2 aria-hidden className="w-4 h-4 text-primary" />
              Campuses
            </h2>
            <p className="text-sm text-muted-foreground">Corridors start at the selected campus and end at the overnight depot.</p>
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">{campuses.length} campuses</span>
        </div>

        <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {campuses.map((c) => {
            const isSelected = c.id === selectedCampusId;
            const depots = restZones.filter((z) => z.campusId === c.id && z.isActive !== false);
            const corridorsCount = routes.filter((r) => r.campusId === c.id || r.originCampusId === c.id || r.destinationCampusId === c.id).length;
            const campusStudents = commuterStudents.filter(
              (s) => s.campusId === c.id || (s.campus && s.campus.toLowerCase().includes(c.name.toLowerCase().slice(0, 4)))
            );
            return (
              <li key={c.id} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={isSelected}
                  data-tour="transport-admin-campus-card"
                  onClick={() => {
                    setSelectedCampusId(c.id);
                  }}
                  className={cn(
                    "w-full h-full text-left p-4 sm:p-5 rounded-2xl border shadow-sm transition-colors flex flex-col justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected ? "bg-brand-50 dark:bg-brand-950/40 border-primary" : "bg-card border-border hover:bg-subtle"
                  )}
                >
                  <span className="block space-y-2 min-w-0">
                    <span className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-xs text-muted-foreground">{c.code || "—"}</span>
                        </span>
                        <span className="block text-base font-semibold text-foreground truncate">{c.name}</span>
                      </span>
                      {isSelected && (
                        <Badge tone="green">
                          <Check aria-hidden className="w-3.5 h-3.5" /> Selected
                        </Badge>
                      )}
                    </span>
                    <span className="block text-xs text-muted-foreground truncate">{c.landmark || c.address || "Address not set"}</span>
                    <span className="grid grid-cols-2 gap-2 bg-subtle p-2.5 rounded-xl text-xs">
                      <span className="min-w-0">
                        <span className="block text-muted-foreground">Start</span>
                        <span className="block font-medium text-foreground truncate">{c.name} terminal</span>
                      </span>
                      <span className="min-w-0">
                        <span className="block text-muted-foreground">{depots.length === 1 ? "Depot" : "Depots"}</span>
                        <span className="block font-medium text-foreground truncate">
                          {depots.length === 0 ? "Not set" : depots.length === 1 ? depots[0].name : `${depots.length} depots`}
                        </span>
                      </span>
                    </span>
                  </span>
                  <span className="flex items-center justify-between gap-2 pt-3 border-t border-border text-xs">
                    <span className="text-muted-foreground tabular-nums">
                      <strong className="text-foreground">{corridorsCount}</strong> corridors · <strong className="text-foreground">{campusStudents.length}</strong> commuters
                    </span>
                    <span className="text-primary font-medium flex items-center gap-1 shrink-0">
                      Open <ArrowRight aria-hidden className="w-4 h-4" />
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
  );
}

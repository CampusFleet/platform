"use client";

import React, { useState, useEffect } from "react";
import { BarChart3, BusFront, RefreshCw } from "lucide-react";
import { Badge, Button, Card, EmptyState, LinkButton, PageHeader, Skeleton, Stat } from "@/components/ui";

const FLEET_STATUS: Record<string, { label: string; tone: "red" | "amber" | "green" | "neutral" }> = {
  UNDER_ALLOCATED: { label: "Needs more buses", tone: "red" },
  OVER_ALLOCATED: { label: "More buses than needed", tone: "amber" },
  OPTIMAL: { label: "Right size", tone: "green" },
};
import type { Route, Bus, Student, Trip } from "@/lib/types";
import { guideHref } from "@/lib/guides/guide-href";

interface TransportManagerDemandViewProps {
  initialRoutes?: Route[];
  initialBuses?: Bus[];
  initialStudents?: Student[];
  initialTrips?: Trip[];
  /** Admin / transport admin: show "Assign buses" (the Bus routes board is on the transport admin desk). */
  canAssignBuses?: boolean;
}

export default function TransportManagerDemandView({
  initialRoutes = [],
  initialBuses = [],
  initialStudents = [],
  initialTrips = [],
  canAssignBuses = false,
}: TransportManagerDemandViewProps) {
  const [routeAnalytics, setRouteAnalytics] = useState<any[]>([]);
  const [isLoadingAnalytics, setIsLoadingAnalytics] = useState(true);

  const fetchRouteAnalytics = async () => {
    setIsLoadingAnalytics(true);
    try {
      const res = await fetch("/api/staff/route-analytics");
      const data = await res.json();
      if (data.success && Array.isArray(data.analytics)) {
        setRouteAnalytics(data.analytics);
      }
    } catch (err) {
      console.error("Failed to fetch route demand analytics:", err);
    } finally {
      setIsLoadingAnalytics(false);
    }
  };

  useEffect(() => {
    fetchRouteAnalytics();
  }, []);

  // Summary Metrics
  const totalCommuterDemand = routeAnalytics.reduce((acc, r) => acc + (r.totalCommuterDemand || 0), 0);
  const totalRecommendedBuses = routeAnalytics.reduce((acc, r) => acc + (r.recommendedBuses || 0), 0);
  const totalActiveBuses = routeAnalytics.reduce((acc, r) => acc + (r.assignedBusesCount || 0), 0);
  const underAllocatedCount = routeAnalytics.filter((r) => r.fleetStatus === "UNDER_ALLOCATED").length;

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <PageHeader
        title="Passenger demand"
        description="Buses needed on each route."
        info={{ text: "Worked out from registered riders and stops, plus a 10% buffer for peak times.", href: guideHref("transport_admin") }}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={fetchRouteAnalytics} loading={isLoadingAnalytics}>
              {!isLoadingAnalytics && <RefreshCw aria-hidden className="w-4 h-4" />} Refresh
            </Button>
            {canAssignBuses && (
              <LinkButton href="/transport-admin/bus-routes">
                <BusFront aria-hidden className="w-4 h-4" /> Assign buses
              </LinkButton>
            )}
          </div>
        }
      />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Riders" value={totalCommuterDemand} hint="Registered on a route" />
        <Stat label="Buses needed" value={totalRecommendedBuses} hint="With 10% peak buffer" />
        <Stat label="Buses assigned" value={totalActiveBuses} hint="On a route now" />
        <Stat
          label="Routes short of buses"
          value={underAllocatedCount}
          hint={underAllocatedCount === 0 ? "All routes covered" : "Need more buses"}
        />
      </div>
      {isLoadingAnalytics && routeAnalytics.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-busy="true">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-72 rounded-2xl" />
          ))}
        </div>
      ) : routeAnalytics.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BarChart3 className="w-5 h-5" />}
            title="No route demand yet"
            action={
              <Button variant="secondary" onClick={fetchRouteAnalytics}>
                Try again
              </Button>
            }
          >
            Create routes and stops first, then riders&apos; registrations show up here.
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {routeAnalytics.map((item) => {
            const status = FLEET_STATUS[item.fleetStatus] ?? { label: String(item.fleetStatus || "Not set"), tone: "neutral" as const };
            return (
              <li key={item.routeId} className="min-w-0">
                <Card className="h-full space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge tone="blue">{item.direction === "HOME_TO_CAMPUS" ? "Incoming, to campus" : "Outgoing, from campus"}</Badge>
                    <Badge tone={status.tone}>{status.label}</Badge>
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-foreground truncate">{item.routeName}</h2>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Distance: {item.totalDistanceKm ? `${item.totalDistanceKm} km` : "Not set"} · Average bus:{" "}
                      {item.avgBusCapacity ? `${item.avgBusCapacity} seats` : "Not set"}
                    </p>
                  </div>
                  <dl className="grid grid-cols-3 gap-2 p-3 bg-subtle rounded-xl text-center">
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-muted-foreground">Demand</dt>
                      <dd className="text-xl font-bold tabular-nums text-foreground">{item.totalCommuterDemand}</dd>
                      <dd className="text-xs text-muted-foreground">{item.paidStudents || 0} paid</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-muted-foreground">Needed</dt>
                      <dd className="text-xl font-bold tabular-nums text-primary">{item.recommendedBuses}</dd>
                      <dd className="text-xs text-muted-foreground">buses, +10%</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs font-medium text-muted-foreground">Assigned</dt>
                      <dd className="text-xl font-bold tabular-nums text-foreground">{item.assignedBusesCount}</dd>
                      <dd className="text-xs text-muted-foreground">{item.utilizationRate || 0}% used</dd>
                    </div>
                  </dl>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">Riders by stop</h3>
                      <span className="text-xs text-muted-foreground">{item.stops?.length || 0} stops</span>
                    </div>
                    <ul className="max-h-40 overflow-y-auto space-y-1 pr-1">
                      {(item.stops || []).map((st: any) => (
                        <li key={st.stopId} className="px-3 py-2 rounded-xl bg-subtle flex items-center justify-between gap-2 text-sm min-w-0">
                          <span className="truncate min-w-0 text-foreground">{st.stopName}</span>
                          <span className="shrink-0 font-medium tabular-nums text-muted-foreground">{st.registeredCount} students</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

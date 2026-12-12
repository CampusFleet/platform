"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { BusFront, RefreshCw, Video } from "lucide-react";
import type { FleetBusMarkerData } from "@/lib/types";
import { freshnessLabel, gpsFreshness } from "@/lib/telematics/freshness";
import type { FleetRun } from "@/lib/manager/fleet-live";
import type { CrewDuty } from "@/lib/crew/duty";
import { MapBoundary } from "@/components/maps/MapBoundary";
import { CrewLiveMap } from "@/components/conductor/CrewLiveMap";
import { Badge, Button, Card, EmptyState, PageHeader, Segmented, Skeleton } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TM_FLEET_TOUR_ID, tmFleetTourSteps } from "@/lib/tours/transport-manager";

const CampusFleetMap = dynamic(() => import("@/components/maps/CampusFleetMap"), {
  ssr: false,
  loading: () => <Skeleton className="w-full h-full rounded-none" />,
});

/**
 * Transport manager → Live fleet. Every run today from /api/transport-manager/fleet-live
 * (refreshed every 10 s while visible): map of buses with GPS, and a list of runs.
 * Tapping a run opens its live map with the passenger counts (/api/crew/duty?tripId=…).
 */

const POLL_MS = 10_000;
type Filter = "ALL" | "IN_PROGRESS" | "SCHEDULED" | "COMPLETED";

function statusTone(s: string): "green" | "neutral" | "amber" | "blue" {
  return s === "IN_PROGRESS" ? "green" : s === "COMPLETED" ? "neutral" : s === "DELAYED" ? "amber" : "blue";
}
function statusLabel(s: string) {
  if (s === "IN_PROGRESS") return "Running";
  const t = s.toLowerCase().replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** `busPath`: the bus monitor of the portal showing this screen, or null when that portal has none (one role, one portal). */
export default function LiveFleetTelematicsView({ initialRuns, busPath = "/transport-manager/buses" }: { initialRuns: FleetRun[]; busPath?: string | null }) {
  const [runs, setRuns] = useState(initialRuns);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<CrewDuty | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/transport-manager/fleet-live", { cache: "no-store" });
      const d = await r.json();
      if (d.success) setRuns(d.runs);
    } catch {
      /* keep last */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = setInterval(() => document.visibilityState === "visible" && refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [refresh]);

  // While a run is open, keep its passenger counts and GPS fresh.
  const openTripId = open?.trip?.id;
  useEffect(() => {
    if (!openTripId) return;
    const id = setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      const r = await fetch(`/api/crew/duty?tripId=${encodeURIComponent(openTripId)}`, { cache: "no-store" }).catch(() => null);
      const d = await r?.json().catch(() => null);
      if (d?.success && d.trip) setOpen(d as CrewDuty);
    }, 8000);
    return () => clearInterval(id);
  }, [openTripId]);

  const openRun = async (tripId: string) => {
    setOpening(tripId);
    try {
      const r = await fetch(`/api/crew/duty?tripId=${encodeURIComponent(tripId)}`, { cache: "no-store" });
      const d = await r.json();
      if (d.success && d.trip) setOpen(d as CrewDuty);
    } finally {
      setOpening(null);
    }
  };

  const shown = runs.filter((r) => filter === "ALL" || r.status === filter || (filter === "SCHEDULED" && r.status === "DELAYED"));
  const markers: FleetBusMarkerData[] = useMemo(
    () =>
      runs
        // Every bus with a known position: live, or its last position (amber = weak, red = offline).
        .filter((r) => r.bus && r.gps)
        // one marker per bus: its running run, else any
        .sort((a, b) => (a.status === "IN_PROGRESS" ? -1 : 0) - (b.status === "IN_PROGRESS" ? -1 : 0))
        .filter((r, i, arr) => arr.findIndex((x) => x.bus!.id === r.bus!.id) === i)
        .map((r) => ({
          busId: r.bus!.id,
          busNumber: Number(r.bus!.number) || 0,
          shortLabel: `Bus ${r.bus!.number ?? ""}`,
          registrationNo: r.bus!.registrationNo || "",
          routeName: r.routeName || undefined,
          tripStatus: r.status,
          latitude: r.gps!.latitude,
          longitude: r.gps!.longitude,
          speedKmh: r.gps!.speedKmh,
          headingDeg: r.gps!.headingDeg,
          state: r.status === "IN_PROGRESS" ? "IN_TRANSIT" : "STANDBY_STARTING_POINT",
          statusText: statusLabel(r.status),
          gpsAgeSeconds: r.gps!.ageSeconds,
        })) as FleetBusMarkerData[],
    [runs]
  );
  // Not while a run's live map covers the screen.
  useAutoTour(TM_FLEET_TOUR_ID, tmFleetTourSteps, !open);
  const count = (s: Filter) => (s === "ALL" ? runs.length : runs.filter((r) => r.status === s || (s === "SCHEDULED" && r.status === "DELAYED")).length);

  if (open) {
    return (
      <div className="fixed inset-0 z-50">
        <CrewLiveMap duty={open} onClose={() => setOpen(null)} />
      </div>
    );
  }

  const busCount = new Set(runs.map((r) => r.bus?.id).filter(Boolean)).size;
  const liveCount = markers.filter((m) => gpsFreshness(m.gpsAgeSeconds) === "live").length;
  const weakCount = markers.filter((m) => gpsFreshness(m.gpsAgeSeconds) === "weak").length;
  const offlineCount = busCount - liveCount - weakCount;
  return (
    <div className="space-y-4 max-w-6xl mx-auto">
      <PageHeader
        title="Live fleet"
        description={`${liveCount} of ${busCount} buses sending GPS now`}
        actions={
          <Button variant="secondary" onClick={refresh} loading={loading}>
            {!loading && <RefreshCw aria-hidden className="w-4 h-4" />} Refresh
          </Button>
        }
      />
      <div data-tour="tm-fleet-map" className="h-[45dvh] min-h-[260px] rounded-2xl overflow-hidden border border-border">
        <MapBoundary where="fleet">
          <CampusFleetMap
            fleetBuses={markers}
            routeCoordinates={[]}
            stops={[]}
            height="100%"
            zoom={12}
            showUserLocation={false}
            showCampusLandmark
            fitFleet
            onBusClick={(m) => {
              const run = runs.find((r) => r.bus?.id === m.busId && r.status === "IN_PROGRESS") || runs.find((r) => r.bus?.id === m.busId);
              if (run) void openRun(run.tripId);
            }}
          />
        </MapBoundary>
      </div>
      <ul aria-label="Map key" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground -mt-2">
        <li className="flex items-center gap-1.5"><span aria-hidden className="w-2.5 h-2.5 rounded-full bg-[#1A73E8]" /> GPS live ({liveCount})</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="w-2.5 h-2.5 rounded-full bg-[#D97706]" /> Weak GPS, 2–10 min ({weakCount})</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="w-2.5 h-2.5 rounded-full bg-[#DC2626]" /> Offline, last place seen ({offlineCount})</li>
      </ul>
      <div data-tour="tm-fleet-filter">
      <Segmented
        label="Filter runs"
        value={filter}
        onChange={setFilter}
        options={[
          { value: "ALL", label: `All (${count("ALL")})` },
          { value: "IN_PROGRESS", label: `Running (${count("IN_PROGRESS")})` },
          { value: "SCHEDULED", label: `Not started (${count("SCHEDULED")})` },
          { value: "COMPLETED", label: `Done (${count("COMPLETED")})` },
        ]}
      />
      </div>
      {shown.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BusFront className="w-5 h-5" />}
            title="No runs"
            action={
              filter !== "ALL" ? (
                <Button variant="secondary" onClick={() => setFilter("ALL")}>
                  Show all runs
                </Button>
              ) : undefined
            }
          >
            Today&apos;s trips appear here after the nightly rollover.
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {shown.map((r) => {
            const fresh = r.gps ? gpsFreshness(r.gps.ageSeconds) : "offline";
            return (
              <li key={r.tripId} className="rounded-2xl bg-card border border-border shadow-sm hover:border-primary/50 min-w-0 flex flex-col">
                <button
                  data-tour="tm-fleet-run"
                  type="button"
                  onClick={() => void openRun(r.tripId)}
                  aria-busy={opening === r.tripId || undefined}
                  className="text-left p-4 space-y-2 min-w-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="text-base font-semibold text-foreground truncate">{r.bus ? `Bus ${r.bus.number}` : "No bus assigned"}</span>
                    <Badge tone={statusTone(r.status)} dot={r.status === "IN_PROGRESS"}>{statusLabel(r.status)}</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground truncate">
                    {[r.shift?.start, r.shift?.name, r.routeName].filter(Boolean).join(" · ") || "Not set"}
                  </p>
                  <p className="text-xs text-muted-foreground truncate">
                    Driver: {r.driverName || "Not set"} · Conductor: {r.conductorName || "Not set"}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge>{r.riders.boarded}/{r.riders.assigned} on board</Badge>
                    {r.riders.absent > 0 && <Badge tone="amber">{r.riders.absent} absent</Badge>}
                    {r.status === "IN_PROGRESS" && r.stopCount > 0 && <Badge tone="blue">Stop {Math.min(r.currentStopIndex + 1, r.stopCount)}/{r.stopCount}</Badge>}
                    {r.delayMinutes > 0 && <Badge tone="amber">{r.delayMinutes} min late</Badge>}
                    <Badge tone={fresh === "live" ? "green" : fresh === "weak" ? "amber" : "red"} dot={fresh === "live"}>
                      {r.gps ? freshnessLabel(r.gps.ageSeconds) : "No GPS yet"}
                    </Badge>
                  </div>
                  {opening === r.tripId && <p className="text-xs text-primary">Opening…</p>}
                </button>
                {r.bus && busPath && (
                  <div className="px-4 pb-3 mt-auto flex justify-end">
                    <Link
                      data-tour="tm-fleet-bus-monitor"
                      href={`${busPath}/${r.bus.id}`}
                      className="inline-flex items-center gap-1.5 h-11 px-2 rounded-xl text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Video aria-hidden className="w-4 h-4" /> Bus monitor and video
                    </Link>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

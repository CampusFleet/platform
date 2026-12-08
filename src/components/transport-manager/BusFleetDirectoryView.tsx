"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  BusFront,
  Camera,
  ChevronRight,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  Video,
  Wifi,
  Zap,
} from "lucide-react";
import type { BusDirectoryItem } from "@/lib/manager/bus-monitor";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Segmented, Stat } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TM_BUSES_TOUR_ID, tmBusesTourSteps } from "@/lib/tours/transport-manager";
import MdvrRecordersPanel from "./MdvrRecordersPanel";
import { CHANNEL_STATE_META, ChannelDot } from "./bus-monitor/channel-health";

type DirectoryFilter = "ALL" | "GPS_LIVE" | "MDVR_READY" | "ALERTS";


export default function BusFleetDirectoryView({
  initialBuses,
  migrationReady,
}: {
  initialBuses: BusDirectoryItem[];
  migrationReady: boolean;
}) {
  const [buses, setBuses] = useState<BusDirectoryItem[]>(initialBuses);
  const [filter, setFilter] = useState<DirectoryFilter>("ALL");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/transport-manager/buses", { cache: "no-store" });
      const data = await res.json();
      if (data?.success && Array.isArray(data.buses)) {
        setBuses(data.buses);
      }
    } catch {
      /* keep last state */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 20_000);
    return () => clearInterval(id);
  }, [refresh]);

  const stats = useMemo(() => {
    const gpsLive = buses.filter((b) => b.gps && b.gps.ageSeconds <= 180).length;
    const mdvrReady = buses.filter((b) => b.mdvr.configured).length;
    const activeAlerts = buses.reduce((sum, b) => sum + b.alerts.active, 0);
    return { total: buses.length, gpsLive, mdvrReady, activeAlerts };
  }, [buses]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return buses.filter((b) => {
      if (filter === "GPS_LIVE" && !(b.gps && b.gps.ageSeconds <= 180)) return false;
      if (filter === "MDVR_READY" && !b.mdvr.configured) return false;
      if (filter === "ALERTS" && b.alerts.active === 0) return false;
      if (!q) return true;
      return (
        String(b.busNumber).includes(q) ||
        b.registrationNo.toLowerCase().includes(q) ||
        (b.routeName || "").toLowerCase().includes(q) ||
        (b.driverName || "").toLowerCase().includes(q) ||
        (b.mdvr.deviceIdNo || "").toLowerCase().includes(q)
      );
    });
  }, [buses, filter, query]);

  useAutoTour(TM_BUSES_TOUR_ID, tmBusesTourSteps);

  return (
    <div className="space-y-4 max-w-6xl mx-auto">
      <PageHeader
        title="Bus monitor"
        description="Pick a bus to see its recorder health, live camera, alerts and boarding roster."
        actions={
          <>
            <Link
              href="/transport-manager/live"
              className="inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl bg-card border border-border text-sm font-semibold text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <MapPin aria-hidden className="w-4 h-4" /> Live fleet
            </Link>
            <Button variant="secondary" onClick={refresh} loading={loading}>
              {!loading && <RefreshCw aria-hidden className="w-4 h-4" />} Refresh
            </Button>
          </>
        }
      />
      {!migrationReady && (
        <Alert tone="warning" title="Recorder settings need a database update">
          Apply <code className="font-mono">20261130_mdvr_device_config.sql</code>. Live GPS, trips, alerts and Face ID captures already load normally.
        </Alert>
      )}
      <div data-tour="tm-buses-stats" className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Stat label="Buses" value={stats.total} />
        <Stat label="GPS live" value={stats.gpsLive} hint="Position in the last 3 min" />
        <Stat label="Recorder linked" value={stats.mdvrReady} hint="Set up or active" />
        <Stat
          label="Open alerts"
          value={stats.activeAlerts}
          hint={stats.activeAlerts > 0 ? "Needs review" : "All clear"}
        />
      </div>

      {migrationReady && <MdvrRecordersPanel buses={buses.map((b) => ({ id: b.id, busNumber: b.busNumber }))} onLinked={refresh} />}

      <div data-tour="tm-buses-filters" className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <Segmented
          label="Filter buses"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "ALL", label: `All (${buses.length})` },
            { value: "GPS_LIVE", label: `GPS live (${stats.gpsLive})` },
            { value: "MDVR_READY", label: `Recorder (${stats.mdvrReady})` },
            { value: "ALERTS", label: `Alerts (${buses.filter((b) => b.alerts.active > 0).length})` },
          ]}
        />
        <Field label="Search buses" className="w-full sm:w-72">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Bus, plate, route, driver or recorder ID"
              autoComplete="off"
              className="pl-9"
            />
          </div>
        </Field>
      </div>

      {filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BusFront className="w-5 h-5" />}
            title="No buses match"
            action={
              filter !== "ALL" || query ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setFilter("ALL");
                    setQuery("");
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          >
            Change the filter or search to see more buses.
          </EmptyState>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((bus) => {
            const gpsLive = Boolean(bus.gps && bus.gps.ageSeconds <= 180);
            const lowVoltage = bus.mdvr.voltageV != null && bus.mdvr.voltageV < 11.5;

            return (
              <Link
                key={bus.id}
                data-tour="tm-buses-card"
                href={`/transport-manager/buses/${bus.id}`}
                className="group block rounded-2xl bg-card border border-border shadow-sm hover:border-primary/50 p-4 space-y-3 transition-colors min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-base font-semibold text-foreground truncate">
                        Bus {bus.busNumber}
                      </span>
                      {bus.activeTrip?.status === "IN_PROGRESS" && (
                        <Badge tone="green" dot>
                          Running
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground truncate">
                      {bus.registrationNo || "Plate not set"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {bus.alerts.active > 0 && (
                      <Badge tone={bus.alerts.critical > 0 ? "red" : "amber"}>
                        <ShieldAlert aria-hidden className="w-3 h-3" /> {bus.alerts.active} alert{bus.alerts.active > 1 ? "s" : ""}
                      </Badge>
                    )}
                    <ChevronRight aria-hidden className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors" />
                  </div>
                </div>

                <div className="space-y-1 min-w-0">
                  <p className="text-sm text-foreground font-medium truncate">
                    Route: {bus.routeName || "Not set"}
                  </p>
                  <p className="text-xs text-muted-foreground truncate">
                    Driver: {bus.driverName || "Not set"} · Conductor: {bus.conductorName || "Not set"}
                  </p>
                  {bus.activeTrip && (
                    <p className="text-xs text-muted-foreground truncate">
                      {[bus.activeTrip.startTime, bus.activeTrip.shiftName].filter(Boolean).join(" · ")} ·{" "}
                      {bus.activeTrip.boarded}/{bus.activeTrip.assigned} boarded
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-border flex flex-wrap items-center gap-1.5">
                  <Badge tone={gpsLive ? "green" : "neutral"} dot={gpsLive}>
                    {gpsLive ? `${Math.round(bus.gps!.speedKmh)} km/h` : "No GPS"}
                  </Badge>

                  <Badge tone={bus.mdvr.configured ? "blue" : "neutral"}>
                    <Video aria-hidden className="w-3 h-3" />
                    {bus.mdvr.deviceIdNo ? `Recorder ${bus.mdvr.deviceIdNo}` : bus.mdvr.configured ? "Recorder ready" : "No recorder"}
                  </Badge>

                  {bus.mdvr.voltageV != null && (
                    <Badge tone={lowVoltage ? "amber" : "neutral"}>
                      <Zap aria-hidden className="w-3 h-3" /> {bus.mdvr.voltageV.toFixed(1)} V{lowVoltage ? " low" : ""}
                    </Badge>
                  )}

                  {bus.mdvr.signalDbm != null && (
                    <Badge tone="neutral">
                      <Wifi aria-hidden className="w-3 h-3" /> {bus.mdvr.signalDbm} dBm
                    </Badge>
                  )}

                  {bus.todayCaptures.total > 0 && (
                    <Badge tone="neutral">
                      <Camera aria-hidden className="w-3 h-3" /> {bus.todayCaptures.matched}/{bus.todayCaptures.total} matched
                    </Badge>
                  )}
                </div>

                {bus.mdvr.channels && bus.mdvr.channels.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-muted-foreground">
                    {bus.mdvr.channels.map((c) => (
                      <span key={c.id} className="inline-flex items-center gap-1" title={`${c.name}: ${CHANNEL_STATE_META[c.state].label}`}>
                        <ChannelDot state={c.state} className="w-1.5 h-1.5" />
                        {c.id}
                        <span className="sr-only">: {CHANNEL_STATE_META[c.state].label}</span>
                      </span>
                    ))}
                  </div>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}


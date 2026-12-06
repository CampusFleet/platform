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
import { Badge, Button, Card, EmptyState, Segmented, Stat } from "@/components/ui";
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

  return (
    <div className="space-y-4 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-gray-900 dark:text-white">
            Bus Monitor & CCTV Directory
          </h1>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Select a bus to see its recorder health, live camera view, alerts and boarding roster.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/transport-manager/live">
            <Button size="sm" variant="secondary">
              <MapPin className="w-4 h-4" /> Live Radar
            </Button>
          </Link>
          <Button size="sm" variant="secondary" onClick={refresh} loading={loading}>
            <RefreshCw className="w-4 h-4" /> Refresh
          </Button>
        </div>
      </div>

      {!migrationReady && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200">
          MDVR configuration tables are pending database migration (<code className="font-mono">20261130_mdvr_device_config.sql</code>). Live GPS, trips, alerts, and Face ID captures already load normally.
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <Stat label="Fleet Buses" value={stats.total} />
        <Stat label="GPS Live" value={stats.gpsLive} hint="Fix ≤ 3 min" />
        <Stat label="MDVR Linked" value={stats.mdvrReady} hint="Configured or active" />
        <Stat
          label="Active Alerts"
          value={stats.activeAlerts}
          hint={stats.activeAlerts > 0 ? "Needs review" : "All clear"}
        />
      </div>

      {migrationReady && <MdvrRecordersPanel buses={buses.map((b) => ({ id: b.id, busNumber: b.busNumber }))} onLinked={refresh} />}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: "ALL", label: `All (${buses.length})` },
            { value: "GPS_LIVE", label: `GPS Live (${stats.gpsLive})` },
            { value: "MDVR_READY", label: `MDVR (${stats.mdvrReady})` },
            { value: "ALERTS", label: `Alerts (${buses.filter((b) => b.alerts.active > 0).length})` },
          ]}
        />
        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search bus, reg, route, MDVR ID..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-white dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800 text-xs text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={<BusFront className="w-8 h-8" />}
            title="No buses match"
            action={
              filter !== "ALL" || query ? (
                <Button
                  size="sm"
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
            Adjust your filter or search query to see fleet buses.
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
                href={`/transport-manager/buses/${bus.id}`}
                className="group block rounded-2xl bg-white dark:bg-zinc-950 border border-gray-200 dark:border-zinc-800 hover:border-blue-500 p-4 space-y-3 transition-colors min-w-0"
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-base font-black text-gray-900 dark:text-white truncate">
                        Bus {bus.busNumber}
                      </span>
                      {bus.activeTrip?.status === "IN_PROGRESS" && (
                        <Badge tone="green" dot>
                          Running
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs font-mono text-gray-500 truncate">
                      {bus.registrationNo || "Not set"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {bus.alerts.active > 0 && (
                      <Badge tone={bus.alerts.critical > 0 ? "red" : "amber"}>
                        <ShieldAlert className="w-3 h-3" /> {bus.alerts.active}
                      </Badge>
                    )}
                    <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-blue-500 transition-colors" />
                  </div>
                </div>

                <div className="space-y-1 text-xs min-w-0">
                  <p className="text-gray-700 dark:text-gray-300 font-semibold truncate">
                    Route: {bus.routeName || "Not set"}
                  </p>
                  <p className="text-gray-500 truncate">
                    Driver: {bus.driverName || "Not set"} · Conductor: {bus.conductorName || "Not set"}
                  </p>
                  {bus.activeTrip && (
                    <p className="text-gray-500 truncate">
                      {[bus.activeTrip.startTime, bus.activeTrip.shiftName].filter(Boolean).join(" · ")} ·{" "}
                      {bus.activeTrip.boarded}/{bus.activeTrip.assigned} boarded
                    </p>
                  )}
                </div>

                <div className="pt-2 border-t border-gray-100 dark:border-zinc-900 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <Badge tone={gpsLive ? "green" : "neutral"} dot={gpsLive}>
                    {gpsLive ? `${Math.round(bus.gps!.speedKmh)} km/h` : "No GPS"}
                  </Badge>

                  <Badge tone={bus.mdvr.configured ? "blue" : "neutral"}>
                    <Video className="w-3 h-3" />
                    {bus.mdvr.deviceIdNo ? `MDVR #${bus.mdvr.deviceIdNo}` : bus.mdvr.configured ? "MDVR Ready" : "MDVR Not set"}
                  </Badge>

                  {bus.mdvr.voltageV != null && (
                    <Badge tone={lowVoltage ? "amber" : "neutral"}>
                      <Zap className="w-3 h-3" /> {bus.mdvr.voltageV.toFixed(1)}V
                    </Badge>
                  )}

                  {bus.mdvr.signalDbm != null && (
                    <Badge tone="neutral">
                      <Wifi className="w-3 h-3" /> {bus.mdvr.signalDbm} dBm
                    </Badge>
                  )}

                  {bus.todayCaptures.total > 0 && (
                    <Badge tone="neutral">
                      <Camera className="w-3 h-3" /> {bus.todayCaptures.matched}/{bus.todayCaptures.total}
                    </Badge>
                  )}
                </div>

                {bus.mdvr.channels && bus.mdvr.channels.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-bold text-gray-500">
                    {bus.mdvr.channels.map((c) => (
                      <span key={c.id} className="inline-flex items-center gap-1" title={`${c.name}: ${CHANNEL_STATE_META[c.state].label}`}>
                        <ChannelDot state={c.state} className="w-1.5 h-1.5" />
                        {c.id}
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


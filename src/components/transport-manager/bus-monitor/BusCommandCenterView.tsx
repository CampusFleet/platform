"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, RefreshCw } from "lucide-react";
import type { BusMonitorDetail } from "@/lib/manager/bus-monitor";
import { Badge, Button, Segmented, Stat } from "@/components/ui";
import { BusOverviewTab } from "./BusOverviewTab";
import { BusLiveFeedTab } from "./BusLiveFeedTab";
import { BusAlertsTab } from "./BusAlertsTab";
import { BusClipsTab } from "./BusClipsTab";
import { BusRosterTab } from "./BusRosterTab";

export type MonitorTab = "overview" | "live" | "alerts" | "clips" | "roster";

export default function BusCommandCenterView({
  initialDetail,
  initialTab = "overview",
}: {
  initialDetail: BusMonitorDetail;
  initialTab?: MonitorTab;
}) {
  const [detail, setDetail] = useState<BusMonitorDetail>(initialDetail);
  const [tab, setTab] = useState<MonitorTab>(initialTab);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/transport-manager/buses/${detail.bus.id}/mdvr-status`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (data?.success && data.detail) {
        setDetail(data.detail);
      }
    } catch {
      /* retain previous state */
    } finally {
      setLoading(false);
    }
  }, [detail.bus.id]);

  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 15_000);

    let es: EventSource | null = null;
    try {
      if (typeof window !== "undefined" && "EventSource" in window) {
        es = new EventSource(`/api/ops/stream?busId=${detail.bus.id}`);
        const onOps = () => void refresh();
        es.addEventListener("GATE", onOps);
        es.addEventListener("INCIDENT", onOps);
        es.addEventListener("INCIDENT_UPDATED", onOps);
        es.addEventListener("INCIDENT_RESOLVED", onOps);
      }
    } catch {
      /* polling fallback active */
    }

    return () => {
      clearInterval(id);
      es?.close();
    };
  }, [detail.bus.id, refresh]);

  const openAlerts = detail.incidents.filter((i) => i.status !== "RESOLVED").length;
  const gpsLive = Boolean(detail.gps && detail.gps.ageSeconds <= 180);

  return (
    <div className="space-y-4 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <Link
            href="/transport-manager/buses"
            className="inline-flex items-center gap-1 text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> All Buses
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black text-gray-900 dark:text-white">
              Bus {detail.bus.busNumber}
            </h1>
            <Badge tone="neutral">{detail.bus.registrationNo || "Not set"}</Badge>
            <Badge tone={gpsLive ? "green" : "neutral"} dot={gpsLive}>
              {gpsLive ? `GPS Live (${Math.round(detail.gps!.speedKmh)} km/h)` : "No GPS"}
            </Badge>
            {openAlerts > 0 && <Badge tone="red">{openAlerts} Active Alert{openAlerts > 1 ? "s" : ""}</Badge>}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
            Route: {detail.bus.routeName || "Not set"} · Driver: {detail.crew.driverName || "Not set"}
          </p>
        </div>

        <Button size="sm" variant="secondary" onClick={refresh} loading={loading}>
          <RefreshCw className="w-4 h-4" /> Refresh
        </Button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        <Stat
          label="MDVR Unit"
          value={detail.mdvr ? `#${detail.mdvr.deviceIdNo}` : "Not set"}
          hint={detail.mdvr?.voltageV != null ? `${detail.mdvr.voltageV.toFixed(1)}V` : "HasH 4-CH"}
        />
        <Stat
          label="4G / SD Card"
          value={detail.mdvr?.signalDbm != null ? `${detail.mdvr.signalDbm} dBm` : "Not set"}
          hint={
            detail.mdvr?.sdUsedGb != null && detail.mdvr?.sdTotalGb != null
              ? `${detail.mdvr.sdUsedGb.toFixed(1)}/${detail.mdvr.sdTotalGb.toFixed(0)} GB`
              : "Storage not set"
          }
        />
        <Stat
          label="Face ID Today"
          value={`${detail.captureStats.matched}/${detail.captureStats.total}`}
          hint={`${detail.captureStats.unauthorized} unknown`}
        />
        <Stat
          label="Alerts"
          value={openAlerts}
          hint={`${detail.incidents.length} recorded`}
        />
        <Stat
          label="Roster Today"
          value={`${detail.roster.filter((r) => r.status === "BOARDED" || r.status === "ALIGHTED").length}/${detail.roster.length}`}
          hint="Boarded / Booked"
        />
      </div>

      {/* Tab Bar */}
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: "overview", label: "Overview" },
          { value: "live", label: "Live 720p Feed" },
          { value: "alerts", label: `Alerts (${openAlerts})` },
          { value: "clips", label: `1080p Clips (${detail.clips.length})` },
          { value: "roster", label: `Roster (${detail.roster.length})` },
        ]}
      />

      {tab === "overview" && <BusOverviewTab detail={detail} onRefresh={refresh} />}
      {tab === "live" && <BusLiveFeedTab detail={detail} onJumpToOverview={() => setTab("overview")} />}
      {tab === "alerts" && (
        <BusAlertsTab busNumber={detail.bus.busNumber} incidents={detail.incidents} onRefresh={refresh} />
      )}
      {tab === "clips" && (
        <BusClipsTab
          busId={detail.bus.id}
          migrationReady={detail.migrationReady}
          clips={detail.clips}
          onRefresh={refresh}
        />
      )}
      {tab === "roster" && <BusRosterTab busNumber={detail.bus.busNumber} roster={detail.roster} />}
    </div>
  );
}


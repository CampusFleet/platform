"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, RefreshCw } from "lucide-react";
import type { BusMonitorDetail } from "@/lib/manager/bus-monitor";
import { Badge, Button, PageHeader, Segmented, Stat } from "@/components/ui";
import { BusOverviewTab } from "./BusOverviewTab";
import { BusLiveFeedTab } from "./BusLiveFeedTab";
import { BusRecordingsTab } from "./BusRecordingsTab";
import { BusAlertsTab } from "./BusAlertsTab";
import { BusRosterTab } from "./BusRosterTab";

export type MonitorTab = "overview" | "live" | "recordings" | "alerts" | "roster";

export default function BusCommandCenterView({
  initialDetail,
  initialTab = "overview",
  initialRecordingDate,
  initialRecordingAt,
}: {
  initialDetail: BusMonitorDetail;
  initialTab?: MonitorTab;
  initialRecordingDate?: string;
  initialRecordingAt?: string;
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
      <PageHeader
        back={
          <Link
            href="/transport-manager/buses"
            className="inline-flex items-center gap-1.5 h-11 -ml-1 px-1 rounded-xl text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft aria-hidden className="w-4 h-4" /> All buses
          </Link>
        }
        title={`Bus ${detail.bus.busNumber}`}
        description={`Route: ${detail.bus.routeName || "Not set"} · Driver: ${detail.crew.driverName || "Not set"}`}
        actions={
          <Button data-tour="tm-bus-refresh" variant="secondary" onClick={refresh} loading={loading}>
            {!loading && <RefreshCw aria-hidden className="w-4 h-4" />} Refresh
          </Button>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="neutral">{detail.bus.registrationNo || "Registration not set"}</Badge>
        <Badge tone={gpsLive ? "green" : "neutral"} dot={gpsLive}>
          {gpsLive ? `GPS live · ${Math.round(detail.gps!.speedKmh)} km/h` : "No GPS"}
        </Badge>
        {openAlerts > 0 && <Badge tone="red">{openAlerts} open alert{openAlerts > 1 ? "s" : ""}</Badge>}
      </div>
      <div data-tour="tm-bus-stats" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <Stat
          label="Recorder"
          value={detail.mdvr ? `#${detail.mdvr.deviceIdNo}` : "Not set"}
          hint={detail.mdvr?.voltageV != null ? `${detail.mdvr.voltageV.toFixed(1)} V` : "Voltage not reported"}
        />
        <Stat
          label="4G signal / SD card"
          value={detail.mdvr?.signalDbm != null ? `${detail.mdvr.signalDbm} dBm` : "Not set"}
          hint={
            detail.mdvr?.sdUsedGb != null && detail.mdvr?.sdTotalGb != null
              ? `${detail.mdvr.sdUsedGb.toFixed(1)}/${detail.mdvr.sdTotalGb.toFixed(0)} GB`
              : "Storage not set"
          }
        />
        <Stat
          label="Face ID today"
          value={`${detail.captureStats.matched}/${detail.captureStats.total}`}
          hint={`${detail.captureStats.unauthorized} unknown`}
        />
        <Stat
          label="Alerts"
          value={openAlerts}
          hint={`${detail.incidents.length} recorded`}
        />
        <Stat
          label="Boarded today"
          value={`${detail.roster.filter((r) => r.status === "BOARDED" || r.status === "ALIGHTED").length}/${detail.roster.length}`}
          hint="Boarded / booked"
        />
      </div>

      <div data-tour="tm-bus-tabs">
      <Segmented
        label="Bus sections"
        value={tab}
        onChange={setTab}
        options={[
          { value: "overview", label: "Overview" },
          { value: "live", label: "Live camera" },
          { value: "alerts", label: `Alerts (${openAlerts})` },
          { value: "recordings", label: "Recordings" },
        { value: "roster", label: `Roster (${detail.roster.length})` },
        ]}
      />
      </div>

      {tab === "overview" && <BusOverviewTab detail={detail} onRefresh={refresh} />}
      {tab === "live" && <BusLiveFeedTab detail={detail} onDetail={setDetail} onJumpToOverview={() => setTab("overview")} />}
      {tab === "recordings" && (
        <BusRecordingsTab
          detail={detail}
          initialDate={initialRecordingDate}
          highlightAt={initialRecordingAt}
        />
      )}
      {tab === "alerts" && (
        <BusAlertsTab busNumber={detail.bus.busNumber} incidents={detail.incidents} onRefresh={refresh} />
      )}
      {tab === "roster" && <BusRosterTab busNumber={detail.bus.busNumber} roster={detail.roster} />}
    </div>
  );
}


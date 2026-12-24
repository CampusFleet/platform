"use client";

import React, { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import {
  Camera,
  Cpu,
  Fuel,
  HardDrive,
  MapPin,
  Radio,
  Save,
  Settings2,
  Users,
  Zap,
} from "lucide-react";
import type { BusMonitorDetail } from "@/lib/manager/bus-monitor";
import { fuelLine } from "@/lib/fuel/labels";
import { ChannelHealthBadge, healthAgeText } from "./channel-health";
import type { LiveBusLocation, Stop } from "@/lib/types";
import { freshnessLabel, gpsFreshness } from "@/lib/telematics/freshness";
import { MapBoundary } from "@/components/maps/MapBoundary";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Skeleton } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { RollCallCard } from "@/components/conductor/RollCallCard";
import { TM_BUS_OVERVIEW_TOUR_ID, tmBusOverviewTourSteps } from "@/lib/tours/transport-manager";
const sentence = (v: string) => {
  const t = v.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
function InfoTile({ label, children, hint }: { label: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="p-3 rounded-xl bg-subtle min-w-0">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="mt-0.5 text-sm font-semibold text-foreground truncate">{children}</div>
      {hint && <p className="text-xs text-muted-foreground truncate">{hint}</p>}
    </div>
  );
}

const CampusFleetMap = dynamic(() => import("@/components/maps/CampusFleetMap"), {
  ssr: false,
  loading: () => <Skeleton className="w-full h-full rounded-none" />,
});


function formatTime(iso: string | null) {
  if (!iso) return "Not set";
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

export function BusOverviewTab({
  detail,
  onRefresh,
}: {
  detail: BusMonitorDetail;
  onRefresh: () => Promise<void>;
}) {
  const { bus, crew, gps, mdvr, gateDevices, todayTrips, recentCaptures } = detail;
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  useAutoTour(TM_BUS_OVERVIEW_TOUR_ID, tmBusOverviewTourSteps, !editing);
  // Roll call of the run that is on now (else the next one not finished). Read-only; hidden when there is none.
  const rollCallTrip = todayTrips.find((t) => t.status === "IN_PROGRESS") || todayTrips.find((t) => t.status === "SCHEDULED") || null;

  const [deviceIdNo, setDeviceIdNo] = useState(mdvr?.deviceIdNo || "");
  const [plateNo, setPlateNo] = useState(mdvr?.plateNo || bus.registrationNo || "");
  const [server1Host, setServer1Host] = useState(mdvr?.server1Host || "");
  const [server2Host, setServer2Host] = useState(mdvr?.server2Host || "");
  const [cmsv6BaseUrl, setCmsv6BaseUrl] = useState(mdvr?.cmsv6BaseUrl || "");
  const [streamLiveUrl, setStreamLiveUrl] = useState(mdvr?.streamLiveUrl || "");
  const [snapshotIntervalS, setSnapshotIntervalS] = useState(String(mdvr?.snapshotIntervalS || 300));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/transport-manager/buses/${bus.id}/mdvr-status`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          deviceIdNo,
          plateNo: plateNo || null,
          server1Host: server1Host || null,
          server2Host: server2Host || null,
          cmsv6BaseUrl: cmsv6BaseUrl || null,
          streamLiveUrl: streamLiveUrl || null,
          snapshotIntervalS: Number(snapshotIntervalS) || 300,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", text: data?.error || "Could not save the recorder settings." });
      } else {
        setFeedback({ type: "ok", text: "Recorder settings saved." });
        setEditing(false);
        await onRefresh();
      }
    } catch (err: any) {
      setFeedback({ type: "err", text: err?.message || "Network error." });
    } finally {
      setSaving(false);
    }
  };

  const isRunning = todayTrips.some((t) => t.status === "IN_PROGRESS");
  // The bus is the focus; its route (run under way, else today's run, else its standing route) is drawn.
  const routeStops = useMemo(
    () =>
      [...(detail.mapRoute?.stops || [])]
        .sort((a, b) => a.order - b.order)
        .map((s) => ({ id: s.id, name: s.name, code: "", latitude: s.latitude, longitude: s.longitude, landmark: "", zoneCode: "" }) as Stop),
    [detail.mapRoute]
  );
  const busLocation: LiveBusLocation | undefined = gps
    ? {
        busId: bus.id,
        tripId: "",
        latitude: gps.latitude,
        longitude: gps.longitude,
        speedKmh: gps.speedKmh,
        headingDeg: gps.headingDeg,
        lastPingAt: gps.timestamp || "",
        estimatedArrivalNextStopMins: 0,
        delayMinutes: 0,
        busNumber: bus.busNumber,
        ageSeconds: gps.ageSeconds,
      }
    : undefined;

  return (
    <div className="space-y-4">
      {feedback && (
        <Alert tone={feedback.type === "ok" ? "success" : "danger"}>{feedback.text}</Alert>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader
            icon={<Cpu className="w-5 h-5" />}
            title="Recorder and cameras"
            subtitle={mdvr ? `Device ID ${mdvr.deviceIdNo}` : "No recorder set up for this bus yet"}
            action={
              <Button size="md" variant="secondary" onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
                <Settings2 aria-hidden className="w-4 h-4" /> {editing ? "Cancel" : "Settings"}
              </Button>
            }
          />
          {editing ? (
            <form onSubmit={handleSave} className="space-y-3 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Recorder device ID" required>
                  <Input required value={deviceIdNo} onChange={(e) => setDeviceIdNo(e.target.value)} placeholder="e.g. 1001" autoComplete="off" />
                </Field>
                <Field label="Plate number">
                  <Input value={plateNo} onChange={(e) => setPlateNo(e.target.value)} placeholder={bus.registrationNo} autoComplete="off" />
                </Field>
                <Field label="Server 1 (CMSV6)">
                  <Input value={server1Host} onChange={(e) => setServer1Host(e.target.value)} placeholder="fleet.lagaam.in" autoComplete="off" className="font-mono" />
                </Field>
                <Field label="Server 2 (JT808 bridge)">
                  <Input value={server2Host} onChange={(e) => setServer2Host(e.target.value)} placeholder="vps-ip:9808" autoComplete="off" className="font-mono" />
                </Field>
                <Field label="CMSV6 portal URL">
                  <Input type="url" value={cmsv6BaseUrl} onChange={(e) => setCmsv6BaseUrl(e.target.value)} placeholder="https://cmsv6.example.com" autoComplete="url" />
                </Field>
                <Field label="Snapshot interval (seconds)">
                  <Input type="number" inputMode="numeric" min={30} max={3600} value={snapshotIntervalS} onChange={(e) => setSnapshotIntervalS(e.target.value)} />
                </Field>
              </div>
              <Field label="Live 720p stream URL (HLS or embed)">
                <Input
                  type="url"
                  value={streamLiveUrl}
                  onChange={(e) => setStreamLiveUrl(e.target.value)}
                  placeholder="https://stream.campusfleet.in/hls/bus-37/ch2.m3u8"
                  autoComplete="off"
                  className="font-mono"
                />
              </Field>
              <div className="flex justify-end">
                <Button type="submit" loading={saving}>
                  {!saving && <Save aria-hidden className="w-4 h-4" />} Save settings
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2">
                <InfoTile label="Server 1 (CMSV6)">
                  <span className="font-mono">{mdvr?.server1Host || "Not set"}</span>
                </InfoTile>
                <InfoTile label="Server 2 (JT808)">
                  <span className="font-mono">{mdvr?.server2Host || "Not set"}</span>
                </InfoTile>
                <InfoTile label="Voltage and 4G signal">
                  <span className="inline-flex items-center gap-1.5">
                    <Zap aria-hidden className="w-4 h-4 text-muted-foreground" />
                    {mdvr?.voltageV != null ? `${mdvr.voltageV.toFixed(1)} V` : "Not set"} ·{" "}
                    {mdvr?.signalDbm != null ? `${mdvr.signalDbm} dBm` : "No signal"}
                  </span>
                </InfoTile>
                <InfoTile label="SD storage">
                  <span className="inline-flex items-center gap-1.5">
                    <HardDrive aria-hidden className="w-4 h-4 text-muted-foreground" />
                    {mdvr?.sdUsedGb != null && mdvr?.sdTotalGb != null
                      ? `${mdvr.sdUsedGb.toFixed(1)} / ${mdvr.sdTotalGb.toFixed(1)} GB`
                      : "Not set"}
                  </span>
                </InfoTile>
                <InfoTile label="Fuel and odometer (from the recorder)">
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <Fuel aria-hidden className="w-4 h-4 text-muted-foreground shrink-0" />
                    <span className="min-w-0 break-words">{fuelLine(detail.fuel)}</span>
                  </span>
                </InfoTile>
              </div>
              <div data-tour="tm-bus-cameras" className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">Cameras (from the recorder)</h3>
                  <span className="text-xs text-muted-foreground">{healthAgeText(mdvr?.channelHealthAt ?? null)}</span>
                </div>
                {mdvr && mdvr.channels.length > 0 ? (
                  <ul className="grid grid-cols-1 min-[400px]:grid-cols-2 sm:grid-cols-4 gap-2">
                    {mdvr.channels.map((c) => (
                      <li key={c.id} className="p-2.5 rounded-xl border border-border space-y-1.5 min-w-0">
                        <p className="text-xs font-medium text-muted-foreground truncate">
                          {c.id} · {c.name}
                        </p>
                        <div className="flex flex-wrap items-center gap-1">
                          <ChannelHealthBadge channel={c} />
                          {c.recording === false && c.state === "LIVE" && <Badge tone="amber">Not recording</Badge>}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">Link this bus&apos;s recorder on the bus monitor page to see its cameras.</p>
                )}
              </div>
              <div className="pt-3 border-t border-border flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>Firmware: {mdvr?.firmwareApp || "Not set"}</span>
                <span>Snapshot every {mdvr?.snapshotIntervalS || 300} s</span>
              </div>
              {gateDevices.length > 0 && (
                <div className="pt-3 border-t border-border space-y-1.5">
                  <h3 className="text-sm font-semibold text-foreground">Paired door and recorder devices</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {gateDevices.map((d) => (
                      <Badge key={d.id} tone="blue">
                        {d.kind} · {d.deviceMac} ({d.door})
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>
        <Card className="flex flex-col">
          <CardHeader
            icon={<MapPin className="w-5 h-5" />}
            title="Live bus position"
            subtitle={
              gps
                ? gpsFreshness(gps.ageSeconds) === "live"
                  ? `${gps.latitude.toFixed(5)}, ${gps.longitude.toFixed(5)} · ${Math.round(gps.speedKmh)} km/h (${gps.ageSeconds} s ago)`
                  : `${freshnessLabel(gps.ageSeconds)}. The map shows where it was.`
                : "No live GPS position yet"
            }
          />
          <div className="h-[34dvh] min-h-[220px] rounded-xl overflow-hidden border border-border flex-1">
            {gps || routeStops.length >= 2 ? (
              <div className="relative h-full">
                <MapBoundary where="bus-monitor">
                  <CampusFleetMap
                    busLocation={busLocation}
                    busName={`Bus ${bus.busNumber}`}
                    tripStatus={isRunning ? "IN_PROGRESS" : "SCHEDULED"}
                    focusBusOnLoad
                    stops={routeStops}
                    routeCoordinates={[]}
                    activeStopIndex={detail.mapRoute?.currentStopIndex ?? 0}
                    height="100%"
                    zoom={15}
                    showUserLocation={false}
                    showCampusLandmark
                  />
                </MapBoundary>
                {/* Top-left, clear of the map's route legend (bottom-left) and buttons (right). */}
                <div className="absolute left-2 top-2 z-10 flex flex-col items-start gap-1 max-w-[calc(100%-4.5rem)] pointer-events-none">
                  {detail.mapRoute?.name && (
                    <p className="max-w-full truncate px-3 py-1.5 rounded-xl bg-card/95 border border-border text-xs font-medium text-foreground shadow-sm">
                      {detail.mapRoute.name}
                    </p>
                  )}
                  {!gps && (
                    <p role="status" className="px-3 py-1.5 rounded-xl bg-card/95 border border-border text-xs font-medium text-muted-foreground shadow-sm">
                      GPS offline. Showing the route only.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="h-full flex items-center justify-center p-4">
                <EmptyState icon={<Radio className="w-5 h-5" />} title="GPS offline">
                  Waiting for a position from the bus GPS or the recorder&apos;s JT808 bridge.
                </EmptyState>
              </div>
            )}
          </div>
        </Card>
      </div>
      {rollCallTrip && <RollCallCard tripId={rollCallTrip.tripId} readOnly />}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader
            icon={<Users className="w-5 h-5" />}
            title="Crew and today's runs"
            subtitle={`Capacity: ${bus.capacity ?? "Not set"} · Route: ${bus.routeName || "Not set"}`}
          />
          <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2 mb-3">
            <InfoTile label="Driver" hint={crew.driverPhone || "No phone"}>
              {crew.driverName || "Not set"}
            </InfoTile>
            <InfoTile label="Conductor" hint={crew.conductorPhone || "No phone"}>
              {crew.conductorName || "Not set"}
            </InfoTile>
          </div>
          {todayTrips.length === 0 ? (
            <p className="text-sm text-muted-foreground">No runs scheduled for this bus today.</p>
          ) : (
            <ul className="space-y-2">
              {todayTrips.map((t) => (
                <li key={t.tripId} className="p-3 rounded-xl border border-border flex items-center justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground truncate">
                      {t.shiftName || "Shift not set"} {t.startTime ? `(${t.startTime})` : ""}
                    </p>
                    <p className="text-xs text-muted-foreground truncate">{t.routeName || "Route not set"}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge tone={t.status === "IN_PROGRESS" ? "green" : t.status === "COMPLETED" ? "neutral" : "blue"} dot={t.status === "IN_PROGRESS"}>
                      {t.status === "IN_PROGRESS" ? "Running" : sentence(t.status)}
                    </Badge>
                    <Badge>
                      <span className="tabular-nums">{t.boarded}/{t.assigned}</span>
                      <span className="sr-only"> boarded</span>
                    </Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader
            icon={<Camera className="w-5 h-5" />}
            title="Face ID captures today"
            subtitle={`${detail.captureStats.matched} matched · ${detail.captureStats.unauthorized} unknown · ${detail.captureStats.rejected} rejected`}
          />
          {recentCaptures.length === 0 ? (
            <p className="text-sm text-muted-foreground">No face-camera captures for this bus today.</p>
          ) : (
            <ul className="space-y-2 max-h-[34dvh] overflow-y-auto pr-1">
              {recentCaptures.map((cap) => (
                <li key={cap.id} className="p-3 rounded-xl bg-subtle flex items-center justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground truncate">
                      {cap.matchedStudentName || (cap.outcome === "UNAUTHORIZED" ? "Unidentified person" : "No match")}
                    </p>
                    <p className="text-xs text-muted-foreground truncate">
                      {formatTime(cap.capturedAt)} · Door {cap.door}
                      {cap.matchDistance != null ? ` · distance ${cap.matchDistance.toFixed(3)}` : ""}
                    </p>
                  </div>
                  <Badge
                    tone={
                      cap.outcome === "BOARDED" || cap.outcome === "PRESENCE"
                        ? "green"
                        : cap.outcome === "UNAUTHORIZED" || cap.outcome === "WRONG_BUS"
                        ? "red"
                        : "neutral"
                    }
                  >
                    {sentence(String(cap.outcome || cap.status))}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

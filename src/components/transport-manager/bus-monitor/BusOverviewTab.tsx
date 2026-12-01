"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import {
  Camera,
  CheckCircle2,
  Cpu,
  HardDrive,
  MapPin,
  Radio,
  Save,
  Settings2,
  Users,
  Zap,
} from "lucide-react";
import type { BusMonitorDetail, MdvrChannelStatus, MdvrChannelsMap } from "@/lib/manager/bus-monitor";
import type { FleetBusMarkerData } from "@/lib/types";
import { MapBoundary } from "@/components/maps/MapBoundary";
import { Badge, Button, Card, CardHeader, EmptyState, cn } from "@/components/ui";

const CampusFleetMap = dynamic(() => import("@/components/maps/CampusFleetMap"), {
  ssr: false,
  loading: () => <div className="w-full h-full bg-gray-100 dark:bg-zinc-900 animate-pulse" />,
});

const CHANNEL_OPTIONS: MdvrChannelStatus[] = ["ACTIVE", "VIDEO_LOSS", "EMPTY"];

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

  const [deviceIdNo, setDeviceIdNo] = useState(mdvr?.deviceIdNo || "");
  const [plateNo, setPlateNo] = useState(mdvr?.plateNo || bus.registrationNo || "");
  const [server1Host, setServer1Host] = useState(mdvr?.server1Host || "120.79.58.1:6608");
  const [server2Host, setServer2Host] = useState(mdvr?.server2Host || "");
  const [cmsv6BaseUrl, setCmsv6BaseUrl] = useState(mdvr?.cmsv6BaseUrl || "");
  const [streamLiveUrl, setStreamLiveUrl] = useState(mdvr?.streamLiveUrl || "");
  const [snapshotIntervalS, setSnapshotIntervalS] = useState(String(mdvr?.snapshotIntervalS || 300));
  const [channels, setChannels] = useState<MdvrChannelsMap>(
    mdvr?.channels || { CH1: "VIDEO_LOSS", CH2: "ACTIVE", CH3: "VIDEO_LOSS", CH4: "VIDEO_LOSS" }
  );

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
          channels,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: "err", text: data?.error || "Failed to save MDVR config." });
      } else {
        setFeedback({ type: "ok", text: "MDVR configuration saved." });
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
  const markers: FleetBusMarkerData[] = gps
    ? [
        {
          busId: bus.id,
          busNumber: bus.busNumber,
          shortLabel: `Bus ${bus.busNumber}`,
          registrationNo: bus.registrationNo,
          routeName: bus.routeName || undefined,
          tripStatus: todayTrips.find((t) => t.status === "IN_PROGRESS")?.status || "SCHEDULED",
          latitude: gps.latitude,
          longitude: gps.longitude,
          speedKmh: gps.speedKmh,
          headingDeg: gps.headingDeg,
          state: isRunning ? "IN_TRANSIT" : "STANDBY_STARTING_POINT",
          statusText: isRunning ? `Moving · ${Math.round(gps.speedKmh)} km/h` : "Standby",
        },
      ]
    : [];

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={cn(
            "rounded-2xl border p-3 text-xs font-semibold flex items-center gap-2",
            feedback.type === "ok"
              ? "border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200"
              : "border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200"
          )}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* MDVR Hardware Status & Config */}
        <Card>
          <CardHeader
            icon={<Cpu className="w-5 h-5" />}
            title="MDVR Hardware & Channels"
            subtitle={mdvr ? `Device ID: ${mdvr.deviceIdNo}` : "HasH 4-channel AHD MDVR not configured yet"}
            action={
              <Button size="sm" variant="secondary" onClick={() => setEditing((v) => !v)}>
                <Settings2 className="w-3.5 h-3.5" /> {editing ? "Cancel" : "Configure"}
              </Button>
            }
          />

          {editing ? (
            <form onSubmit={handleSave} className="space-y-3 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400">MDVR Device ID *</span>
                  <input
                    required
                    value={deviceIdNo}
                    onChange={(e) => setDeviceIdNo(e.target.value)}
                    placeholder="e.g. 1001"
                    className="w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400">Plate Number</span>
                  <input
                    value={plateNo}
                    onChange={(e) => setPlateNo(e.target.value)}
                    placeholder={bus.registrationNo}
                    className="w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400">Server1 (CMSV6)</span>
                  <input
                    value={server1Host}
                    onChange={(e) => setServer1Host(e.target.value)}
                    placeholder="120.79.58.1:6608"
                    className="w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400">Server2 (JT808 Bridge)</span>
                  <input
                    value={server2Host}
                    onChange={(e) => setServer2Host(e.target.value)}
                    placeholder="vps-ip:9808"
                    className="w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs font-mono"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400">CMSV6 Portal URL</span>
                  <input
                    value={cmsv6BaseUrl}
                    onChange={(e) => setCmsv6BaseUrl(e.target.value)}
                    placeholder="https://cmsv6.example.com"
                    className="w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400">Snapshot Interval (s)</span>
                  <input
                    type="number"
                    min={30}
                    max={3600}
                    value={snapshotIntervalS}
                    onChange={(e) => setSnapshotIntervalS(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400">Live 720p Stream URL (HLS / Embed)</span>
                <input
                  value={streamLiveUrl}
                  onChange={(e) => setStreamLiveUrl(e.target.value)}
                  placeholder="https://stream.campusfleet.in/hls/bus-37/ch2.m3u8"
                  className="w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs font-mono"
                />
              </label>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(["CH1", "CH2", "CH3", "CH4"] as const).map((ch) => (
                  <label key={ch} className="block space-y-1">
                    <span className="text-[10px] font-bold text-gray-500">{ch}</span>
                    <select
                      value={channels[ch]}
                      onChange={(e) =>
                        setChannels((prev) => ({ ...prev, [ch]: e.target.value as MdvrChannelStatus }))
                      }
                      className="w-full px-2 py-1.5 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs"
                    >
                      {CHANNEL_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt.replace("_", " ")}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>

              <div className="flex justify-end">
                <Button type="submit" size="sm" loading={saving}>
                  <Save className="w-3.5 h-3.5" /> Save MDVR Config
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 rounded-xl bg-gray-50 dark:bg-zinc-900">
                  <span className="text-[10px] font-bold uppercase text-gray-500">Server1 (CMSV6)</span>
                  <p className="font-mono font-semibold truncate mt-0.5">{mdvr?.server1Host || "Not set"}</p>
                </div>
                <div className="p-2.5 rounded-xl bg-gray-50 dark:bg-zinc-900">
                  <span className="text-[10px] font-bold uppercase text-gray-500">Server2 (JT808)</span>
                  <p className="font-mono font-semibold truncate mt-0.5">{mdvr?.server2Host || "Not set"}</p>
                </div>
                <div className="p-2.5 rounded-xl bg-gray-50 dark:bg-zinc-900">
                  <span className="text-[10px] font-bold uppercase text-gray-500">Voltage & 4G Signal</span>
                  <p className="font-semibold mt-0.5 flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-amber-500" />
                    {mdvr?.voltageV != null ? `${mdvr.voltageV.toFixed(1)}V` : "Not set"} ·{" "}
                    {mdvr?.signalDbm != null ? `${mdvr.signalDbm} dBm` : "No signal"}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-gray-50 dark:bg-zinc-900">
                  <span className="text-[10px] font-bold uppercase text-gray-500">SD Storage</span>
                  <p className="font-semibold mt-0.5 flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5 text-blue-500" />
                    {mdvr?.sdUsedGb != null && mdvr?.sdTotalGb != null
                      ? `${mdvr.sdUsedGb.toFixed(1)} / ${mdvr.sdTotalGb.toFixed(1)} GB`
                      : "Not set"}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2">
                {(["CH1", "CH2", "CH3", "CH4"] as const).map((ch) => {
                  const st = mdvr?.channels?.[ch] ?? "NOT_SET";
                  const tone = st === "ACTIVE" ? "green" : st === "VIDEO_LOSS" ? "amber" : "neutral";
                  const hint = ch === "CH1" ? "Door" : ch === "CH2" ? "Aisle" : ch === "CH3" ? "Rear" : "Aux";
                  return (
                    <div key={ch} className="p-2 rounded-xl border border-gray-200 dark:border-zinc-800 text-center space-y-1">
                      <div className="text-[10px] font-bold text-gray-500">
                        {ch} · {hint}
                      </div>
                      <Badge tone={tone} className="text-[10px] px-1.5">
                        {st === "NOT_SET" ? "Not set" : st === "VIDEO_LOSS" ? "Loss" : st === "ACTIVE" ? "Active" : "Empty"}
                      </Badge>
                    </div>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-gray-100 dark:border-zinc-900 flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-500">
                <span>Firmware: {mdvr?.firmwareApp || "Not set"}</span>
                <span>Snapshot every {mdvr?.snapshotIntervalS || 300}s</span>
              </div>

              {gateDevices.length > 0 && (
                <div className="pt-2 border-t border-gray-100 dark:border-zinc-900 space-y-1">
                  <span className="text-[10px] font-bold uppercase text-gray-500">Paired Gate / MDVR Devices</span>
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

        {/* Live GPS Map */}
        <Card className="flex flex-col">
          <CardHeader
            icon={<MapPin className="w-5 h-5" />}
            title="Live Bus Position"
            subtitle={
              gps
                ? `${gps.latitude.toFixed(5)}, ${gps.longitude.toFixed(5)} · ${Math.round(gps.speedKmh)} km/h (${gps.ageSeconds}s ago)`
                : "No live GPS fix cached yet"
            }
          />
          <div className="h-[34dvh] min-h-[220px] rounded-2xl overflow-hidden border border-gray-200 dark:border-zinc-800 flex-1">
            {gps ? (
              <MapBoundary where="bus-monitor">
                <CampusFleetMap
                  fleetBuses={markers}
                  routeCoordinates={[]}
                  stops={[]}
                  height="100%"
                  zoom={14}
                  showUserLocation={false}
                  showCampusLandmark
                />
              </MapBoundary>
            ) : (
              <div className="h-full flex items-center justify-center p-4">
                <EmptyState icon={<Radio className="w-7 h-7" />} title="GPS offline">
                  Waiting for telemetry ping from bus GPS or MDVR JT808 bridge.
                </EmptyState>
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Crew + Today's Trips + Recent Face Captures */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader
            icon={<Users className="w-5 h-5" />}
            title="Crew & Today's Runs"
            subtitle={`Capacity: ${bus.capacity ?? "Not set"} · Route: ${bus.routeName || "Not set"}`}
          />
          <div className="grid grid-cols-2 gap-2 text-xs mb-3">
            <div className="p-2.5 rounded-xl bg-gray-50 dark:bg-zinc-900">
              <span className="text-[10px] font-bold uppercase text-gray-500">Driver</span>
              <p className="font-bold truncate mt-0.5">{crew.driverName || "Not set"}</p>
              <p className="text-[11px] text-gray-500">{crew.driverPhone || "No phone"}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-gray-50 dark:bg-zinc-900">
              <span className="text-[10px] font-bold uppercase text-gray-500">Conductor</span>
              <p className="font-bold truncate mt-0.5">{crew.conductorName || "Not set"}</p>
              <p className="text-[11px] text-gray-500">{crew.conductorPhone || "No phone"}</p>
            </div>
          </div>

          {todayTrips.length === 0 ? (
            <p className="text-xs text-gray-500">No runs scheduled for this bus today.</p>
          ) : (
            <div className="space-y-2">
              {todayTrips.map((t) => (
                <div
                  key={t.tripId}
                  className="p-3 rounded-xl border border-gray-200 dark:border-zinc-800 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold truncate">
                      {t.shiftName || "Shift"} {t.startTime ? `(${t.startTime})` : ""}
                    </p>
                    <p className="text-gray-500 truncate">{t.routeName || "Not set"}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge tone={t.status === "IN_PROGRESS" ? "green" : t.status === "COMPLETED" ? "neutral" : "blue"}>
                      {t.status}
                    </Badge>
                    <Badge>
                      {t.boarded}/{t.assigned}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <CardHeader
            icon={<Camera className="w-5 h-5" />}
            title="Recent Face ID Captures Today"
            subtitle={`${detail.captureStats.matched} matched · ${detail.captureStats.unauthorized} unknown · ${detail.captureStats.rejected} rejected`}
          />
          {recentCaptures.length === 0 ? (
            <p className="text-xs text-gray-500">No gate or MDVR face captures recorded for this bus today.</p>
          ) : (
            <div className="space-y-2 max-h-[34dvh] overflow-y-auto pr-1">
              {recentCaptures.map((cap) => (
                <div
                  key={cap.id}
                  className="p-2.5 rounded-xl bg-gray-50 dark:bg-zinc-900 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold truncate">
                      {cap.matchedStudentName || (cap.outcome === "UNAUTHORIZED" ? "Unidentified person" : "No match")}
                    </p>
                    <p className="text-[11px] text-gray-500 truncate">
                      {formatTime(cap.capturedAt)} · Door {cap.door}
                      {cap.matchDistance != null ? ` · dist ${cap.matchDistance.toFixed(3)}` : ""}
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
                    {cap.outcome || cap.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

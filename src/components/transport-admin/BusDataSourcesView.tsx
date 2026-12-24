"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Cable, Camera, Cpu, DoorOpen, MapPin, Search, Video } from "lucide-react";
import type { BusDataSourceRow } from "@/lib/telematics/data-sources";
import { LOCATION_KIND_LABEL, LOCATION_KINDS, type LocationSourceSetting } from "@/lib/telematics/source-kinds";
import { Alert, Badge, Button, Card, EmptyState, Input, PageHeader, SelectMenu, Sheet, Skeleton, useToast } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TA_DATA_SOURCES_TOUR_ID, taDataSourcesTourSteps } from "@/lib/tours/transport-admin";
import { guideHref } from "@/lib/guides/guide-href";
/**
 * Bus Data Sources (/engineer/data-sources, transport engineers only): one card per bus showing which device feeds it,
 * like the RFID-card → student and ESP32 → bus pairing, but for every kind of bus data:
 * live position (choose the source), cameras (Lagaam recorder), GPS unit / RFID reader (ESP32) and door cameras.
 */
const SETTING_OPTIONS: { value: LocationSourceSetting; label: string; sublabel: string }[] = [
  { value: "auto", label: "Automatic", sublabel: "Best device reporting now" },
  { value: "recorder", label: LOCATION_KIND_LABEL.recorder, sublabel: "Falls back if it stops for 90 s" },
  { value: "gps_device", label: LOCATION_KIND_LABEL.gps_device, sublabel: "Falls back if it stops for 90 s" },
  { value: "phone", label: LOCATION_KIND_LABEL.phone, sublabel: "Falls back if it stops for 90 s" },
];
const SHORT: Record<(typeof LOCATION_KINDS)[number], string> = { recorder: "Recorder", gps_device: "GPS unit", phone: "Phone" };
type Recorder = { deviceId: string; plate: string; linkedBusId: number | null; suggestedBusId: number | null };
function Row({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 min-w-0 py-2.5 border-t border-border first:border-t-0">
      <span aria-hidden className="mt-0.5 w-8 h-8 shrink-0 rounded-lg bg-subtle text-muted-foreground flex items-center justify-center">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <div className="mt-0.5 min-w-0">{children}</div>
      </div>
    </div>
  );
}
export function BusDataSourcesView() {
  const toast = useToast();
  const [rows, setRows] = useState<BusDataSourceRow[] | null>(null);
  const [settingSaved, setSettingSaved] = useState(true);
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState<number | null>(null);
  // Link-a-recorder sheet
  const [linkFor, setLinkFor] = useState<BusDataSourceRow | null>(null);
  const [recorders, setRecorders] = useState<Recorder[] | null>(null);
  const [recError, setRecError] = useState<string | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/transport-admin/data-sources", { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not load the buses.");
      setRows(d.rows);
      setSettingSaved(d.settingSaved);
      setCanEdit(Boolean(d.canEdit));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
    // "Reporting now" changes every minute.
    const t = window.setInterval(() => !document.hidden && void load(), 30_000);
    return () => window.clearInterval(t);
  }, [load]);
  useAutoTour(TA_DATA_SOURCES_TOUR_ID, taDataSourcesTourSteps, Boolean(rows?.length));
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => !needle || `bus ${r.busNumber} ${r.registrationNo ?? ""}`.toLowerCase().includes(needle));
  }, [rows, q]);
  const setSource = async (row: BusDataSourceRow, value: LocationSourceSetting) => {
    if (value === row.locationSource) return;
    setSaving(row.busId);
    try {
      const r = await fetch("/api/transport-admin/data-sources", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ busId: row.busId, locationSource: value }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not save.");
      setRows((list) => list?.map((x) => (x.busId === row.busId ? { ...x, locationSource: value } : x)) ?? null);
      toast(`Bus ${row.busNumber}: position now from ${SETTING_OPTIONS.find((o) => o.value === value)?.label}.`);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setSaving(null);
    }
  };
  const openLink = async (row: BusDataSourceRow) => {
    setLinkFor(row);
    setRecorders(null);
    setRecError(null);
    try {
      const r = await fetch("/api/transport-manager/mdvr/devices", { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not list the recorders.");
      if (!d.configured) throw new Error("Lagaam is not set up yet (CMSV6 settings).");
      setRecorders(d.devices);
    } catch (e) {
      setRecError((e as Error).message);
    }
  };
  const link = async (deviceId: string) => {
    if (!linkFor) return;
    setLinking(deviceId);
    try {
      const r = await fetch("/api/transport-manager/mdvr/devices", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deviceId, busId: linkFor.busId }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not link.");
      toast(`Recorder ${deviceId} linked to Bus ${linkFor.busNumber}.`);
      setLinkFor(null);
      void load();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setLinking(null);
    }
  };
  const busLabel = (id: number | null) => (id == null ? null : rows?.find((r) => r.busId === id)?.busNumber);
  return (
    <div className="max-w-6xl mx-auto space-y-4">
      <PageHeader
        title="Bus Data Sources"
        description="Which device feeds each bus."
        info={{ text: "Shows the device behind each bus's live position, cameras, GPS unit, RFID reader and door cameras.", href: guideHref("engineer") }}
      />
      {!settingSaved && (
        <Alert tone="warning" title="Position source cannot be saved yet">
          Apply migration 20261211_bus_location_source.sql in Supabase. Until then every bus uses Automatic.
        </Alert>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="relative max-w-sm">
        <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <Input aria-label="Find a bus" placeholder="Find a bus" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
      </div>
      {!rows && !error && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-72" />
          ))}
        </div>
      )}
      {rows && shown.length === 0 && (
        <EmptyState icon={<Cable className="w-6 h-6" />} title={rows.length ? "No bus matches" : "No buses yet"}>
          {rows.length ? "Try another bus number." : "Add buses in Bus Fleet first."}
        </EmptyState>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((row) => {
          const reporting = LOCATION_KINDS.filter((k) => row.lastSeen[k]);
          return (
            <li key={row.busId} className="min-w-0">
              <Card className="h-full" data-tour="ta-data-sources-card">
                <div className="flex items-center justify-between gap-2 min-w-0 mb-1">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-foreground truncate">Bus {row.busNumber}</h2>
                    <p className="text-xs text-muted-foreground truncate">{row.registrationNo || "Registration not set"}</p>
                  </div>
                  {reporting.length > 0 ? <Badge tone="green" dot>Position live</Badge> : <Badge>No position now</Badge>}
                </div>
                <Row icon={<MapPin className="w-4 h-4" />} label="Live position from">
                  <div data-tour="ta-data-sources-location">
                    <SelectMenu
                      aria-label={`Bus ${row.busNumber} position source`}
                      size="sm"
                      value={row.locationSource}
                      onChange={(v) => setSource(row, v as LocationSourceSetting)}
                      disabled={!canEdit || !settingSaved || saving === row.busId}
                      options={SETTING_OPTIONS}
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {LOCATION_KINDS.map((k) => (
                      <Badge key={k} tone={row.lastSeen[k] ? "green" : "neutral"}>
                        {SHORT[k]}: {row.lastSeen[k] ? "reporting" : "silent"}
                      </Badge>
                    ))}
                  </div>
                </Row>
                <Row icon={<Video className="w-4 h-4" />} label="Cameras (video recorder)">
                  {row.recorder ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-mono text-foreground break-all">{row.recorder.deviceId}</span>
                      <Badge tone={row.recorder.online ? "green" : "neutral"}>{row.recorder.online ? "Online" : row.recorder.online === false ? "Offline" : "Not checked"}</Badge>
                      {row.recorder.channels > 0 && <Badge>{row.recorder.channels} cameras</Badge>}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm text-muted-foreground">Not linked</span>
                      {canEdit && (
                        <Button size="sm" variant="secondary" data-tour="ta-data-sources-link" onClick={() => openLink(row)}>
                          <Camera aria-hidden className="w-4 h-4" /> Link recorder
                        </Button>
                      )}
                    </div>
                  )}
                </Row>
                <Row icon={<Cpu className="w-4 h-4" />} label="GPS unit / RFID reader (ESP32)">
                  <p className="text-sm text-foreground">
                    GPS: <span className="font-mono break-all">{row.gpsDeviceId || "Not set"}</span>
                  </p>
                  <p className="text-sm text-foreground">
                    RFID: <span className="font-mono break-all">{row.rfidDeviceId || "Not set"}</span>
                  </p>
                  <Link href="/engineer/esp32" className="text-xs font-medium text-primary underline-offset-2 hover:underline inline-flex min-h-11 sm:min-h-0 items-center">
                    Change in ESP32 Terminals
                  </Link>
                </Row>
                <Row icon={<DoorOpen className="w-4 h-4" />} label="Door cameras">
                  <p className="text-sm text-foreground">{row.doorCameras ? `${row.doorCameras} paired` : "None"}</p>
                </Row>
              </Card>
            </li>
          );
        })}
      </ul>
      <Sheet open={Boolean(linkFor)} onClose={() => setLinkFor(null)} title={linkFor ? `Link a recorder to Bus ${linkFor.busNumber}` : "Link a recorder"}>
        <div className="space-y-3">
          {recError && <Alert tone="danger">{recError}</Alert>}
          {!recorders && !recError && <Skeleton className="h-32" />}
          {recorders && recorders.length === 0 && <p className="text-sm text-muted-foreground">No recorders in the Lagaam account.</p>}
          <ul className="space-y-2">
            {(recorders ?? []).map((d) => {
              const other = d.linkedBusId != null && d.linkedBusId !== linkFor?.busId ? busLabel(d.linkedBusId) : null;
              const suggested = d.suggestedBusId === linkFor?.busId;
              return (
                <li key={d.deviceId} className="flex items-center justify-between gap-2 rounded-xl border border-border p-3 min-w-0">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground truncate">{d.plate || d.deviceId}</p>
                    <p className="text-xs text-muted-foreground font-mono break-all">{d.deviceId}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {suggested && <Badge tone="blue">Name matches this bus</Badge>}
                      {other != null && <Badge tone="amber">Now on Bus {other}</Badge>}
                    </div>
                  </div>
                  <Button size="sm" onClick={() => link(d.deviceId)} loading={linking === d.deviceId}>
                    {other != null ? "Move here" : "Link"}
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      </Sheet>
    </div>
  );
}

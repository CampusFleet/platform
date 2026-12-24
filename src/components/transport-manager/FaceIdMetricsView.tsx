"use client";
import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, XCircle, RefreshCw } from "lucide-react";
import type { FaceMetrics } from "@/lib/biometrics-metrics";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, PageHeader, Select, Skeleton, Stat } from "@/components/ui";
import { guideHref } from "@/lib/guides/guide-href";
const fmtPct = (v: number | null) => (v === null || v === undefined ? "—" : `${(v * 100).toFixed(1)}%`);
const fmtMs = (v: number | null) => (v === null ? "—" : v < 1000 ? `${v} ms` : `${(v / 1000).toFixed(1)} s`);
export function FaceIdMetricsView() {
  const [days, setDays] = useState(14);
  const [busIds, setBusIds] = useState("");
  const [data, setData] = useState<{ metrics: FaceMetrics; evaluation: { go: boolean; checks: { name: string; ok: boolean; value: any }[] } } | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/biometrics/metrics?days=${days}&busIds=${encodeURIComponent(busIds)}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      setData(await res.json());
    } catch {
      setLoadError("Could not load the Face ID metrics. Check your connection and tap Refresh.");
    } finally {
      setLoading(false);
    }
  }, [days, busIds]);
  useEffect(() => {
    load();
  }, [load]);
  const m = data?.metrics;
  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <PageHeader
        title="Face ID pilot metrics"
        description="Face-camera accuracy, speed and device health."
        info={{ text: "Use these numbers to decide whether to roll out face ID (go / no-go).", href: guideHref("transport_manager") }}
      />
      <div className="grid grid-cols-1 sm:grid-cols-[12rem_minmax(0,16rem)_auto] gap-3 items-end">
        <Field label="Period">
          <Select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[1, 7, 14, 30, 90].map((d) => <option key={d} value={d}>Last {d} day{d > 1 ? "s" : ""}</option>)}
          </Select>
        </Field>
        <Field label="Pilot bus ids" hint="Comma separated, e.g. 3,7">
          <Input value={busIds} onChange={(e) => setBusIds(e.target.value)} inputMode="numeric" autoComplete="off" placeholder="All buses" />
        </Field>
        <Button variant="secondary" onClick={load} loading={loading} className="sm:mb-[1.375rem]">
          {!loading && <RefreshCw aria-hidden className="w-4 h-4" />} Refresh
        </Button>
      </div>
      {loadError && <Alert tone="danger">{loadError}</Alert>}
      {!m && loading && (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-24 rounded-2xl" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-20" />)}
          </div>
        </div>
      )}
      {m && (
        <>
          <Alert
            tone={data!.evaluation.go ? "success" : "warning"}
            title={data!.evaluation.go ? "Go: criteria met for fleet roll-out" : "Not ready yet: see the failing criteria"}
          >
            <ul className="mt-2 grid sm:grid-cols-2 gap-1.5 text-sm">
              {data!.evaluation.checks.map((c) => (
                <li key={c.name} className="flex items-center gap-2 text-foreground">
                  {c.ok ? <CheckCircle2 aria-hidden className="w-4 h-4 shrink-0 text-success" /> : <XCircle aria-hidden className="w-4 h-4 shrink-0 text-danger" />}
                  <span className="sr-only">{c.ok ? "Passed:" : "Failed:"}</span>
                  <span className="min-w-0">{c.name}</span>
                </li>
              ))}
            </ul>
          </Alert>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="Door crossings" value={m.captures} hint={`${m.decided} decided`} />
            <Stat label="Match rate" value={fmtPct(m.matchRate)} hint={`${fmtPct(m.rosterMatchShare)} found in bus roster`} />
            <Stat label="Unregistered faces" value={fmtPct(m.unknownRate)} hint={`${m.unauthorizedIncidents} intruder alerts`} />
            <Stat label="False alerts reported" value={m.falseAlertReports} hint={`${fmtPct(m.falseAlertRate)} of intruder alerts`} />
            <Stat label="Spoof attempts blocked" value={m.spoofRejected} />
            <Stat label="Unusable frames" value={m.rejectedLowQuality} hint="Blurred, too small or side-on" />
            <Stat label="Decision time p50 / p95" value={`${fmtMs(m.latencyP50Ms)} / ${fmtMs(m.latencyP95Ms)}`} />
            <Stat label="Uploaded from offline buffer" value={fmtPct(m.offlineUploadShare)} />
            <Stat label="Devices online" value={`${m.devices.online}/${m.devices.total}`} hint={`${m.devices.staleQueues} with a queue older than 1 h`} />
            <Stat label="Unprocessed captures" value={m.failedPending} />
            <Stat
              label="Match threshold"
              value={m.threshold ? m.threshold.threshold : "—"}
              hint={m.threshold?.calibratedAt ? `Calibrated, FNMR ${fmtPct(m.threshold.fnmr)}` : "Provisional: run calibration"}
            />
          </div>
          <Card>
            <CardHeader title="Outcomes" />
            <div className="flex flex-wrap gap-2">
              {Object.entries(m.outcomes).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                <Badge key={k}>
                  {k.replace(/_/g, " ").toLowerCase()}: <span className="tabular-nums">{v}</span>
                </Badge>
              ))}
              {Object.keys(m.outcomes).length === 0 && <p className="text-sm text-muted-foreground">No door crossings in this period yet.</p>}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

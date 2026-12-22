"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ExternalLink, Film, MapPin, Search, ShieldAlert } from "lucide-react";
import { Badge, Button, Card, EmptyState, Field, Input, Segmented, Select, Sheet, Skeleton, Textarea, useToast } from "@/components/ui";
import type { AlertStatus, MdvrAlarmResolutionKind } from "@/lib/mdvr/seat-check-rules";

export interface MdvrAlarmItem {
  guid: string;
  busId: number | null;
  busNumber: number | null;
  registrationNo: string | null;
  alarmType: number;
  name: string;
  kind: "critical" | "normal" | "informational";
  alarmAt: string | null;
  latitude: number | null;
  longitude: number | null;
  status: AlertStatus;
  resolutionKind: MdvrAlarmResolutionKind | null;
  resolutionNotes: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
}

const KIND_BADGE: Record<MdvrAlarmItem["kind"], { tone: "red" | "amber" | "neutral"; label: string }> = {
  critical: { tone: "red", label: "Critical" },
  normal: { tone: "amber", label: "Warning" },
  informational: { tone: "neutral", label: "Info" },
};

const STATUS_BADGE: Record<AlertStatus, { tone: "red" | "amber" | "green"; label: string }> = {
  OPEN: { tone: "red", label: "Open" },
  ACKNOWLEDGED: { tone: "amber", label: "Acknowledged" },
  RESOLVED: { tone: "green", label: "Resolved" },
};

const RESOLUTION_OPTIONS: { value: MdvrAlarmResolutionKind; label: string }[] = [
  { value: "ACKNOWLEDGED_ISSUE", label: "Checked and handled" },
  { value: "HARDWARE_ISSUE", label: "Hardware / wiring issue" },
  { value: "NON_HUMAN_OR_NOISE", label: "Routine noise / false trigger" },
  { value: "FALSE_ALARM", label: "False alarm" },
  { value: "OTHER", label: "Other" },
];

const RESOLUTION_TEXT: Record<MdvrAlarmResolutionKind, string> = {
  ACKNOWLEDGED_ISSUE: "Checked and handled",
  HARDWARE_ISSUE: "Hardware / wiring issue",
  NON_HUMAN_OR_NOISE: "Routine noise",
  FALSE_ALARM: "False alarm",
  OTHER: "Resolved",
};

function istDateAndTime(iso: string | null): { date: string; hhmm: string } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const ist = new Date(d.getTime() + 5.5 * 3600_000).toISOString();
  return { date: ist.slice(0, 10), hhmm: ist.slice(11, 16) };
}

export function SecurityMdvrAlarmsTab({
  alarms,
  loading,
  includeInfo,
  onIncludeInfoChange,
  onUpdated,
}: {
  alarms: MdvrAlarmItem[];
  loading: boolean;
  includeInfo: boolean;
  onIncludeInfoChange: (v: boolean) => void;
  onUpdated: (updated: MdvrAlarmItem) => void;
}) {
  const toast = useToast();
  const [statusFilter, setStatusFilter] = useState<AlertStatus | "ALL">("ALL");
  const [kindFilter, setKindFilter] = useState<"ALL" | "critical" | "normal">("ALL");
  const [search, setSearch] = useState("");
  const [busyGuid, setBusyGuid] = useState<string | null>(null);
  const [resolving, setResolving] = useState<MdvrAlarmItem | null>(null);
  const [resKind, setResKind] = useState<MdvrAlarmResolutionKind>("ACKNOWLEDGED_ISSUE");
  const [resNotes, setResNotes] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alarms.filter((a) => {
      if (statusFilter !== "ALL" && a.status !== statusFilter) return false;
      if (kindFilter !== "ALL" && a.kind !== kindFilter) return false;
      if (q) {
        const hay = [a.busNumber != null ? `bus ${a.busNumber}` : "", a.registrationNo ?? "", a.name, String(a.alarmType)].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [alarms, statusFilter, kindFilter, search]);

  const submitPatch = async (alarm: MdvrAlarmItem, status: AlertStatus, resolutionKind?: MdvrAlarmResolutionKind, resolutionNotes?: string) => {
    setBusyGuid(alarm.guid);
    try {
      const r = await fetch(`/api/transport-manager/mdvr-alarms/${encodeURIComponent(alarm.guid)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status, resolutionKind, resolutionNotes: resolutionNotes || undefined }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not update alarm.");
      onUpdated({ ...alarm, ...d.alarm });
      toast(status === "RESOLVED" ? "Alarm resolved." : "Alarm acknowledged.", { tone: "success" });
      setResolving(null);
      setResNotes("");
    } catch (e) {
      toast((e as Error).message || "Could not update alarm.", { tone: "error" });
    } finally {
      setBusyGuid(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <Segmented<AlertStatus | "ALL">
          label="Alarm status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: "ALL", label: "All" },
            { value: "OPEN", label: "Open" },
            { value: "ACKNOWLEDGED", label: "Acknowledged" },
            { value: "RESOLVED", label: "Resolved" },
          ]}
        />
        <div className="grid grid-cols-1 sm:grid-cols-[11rem_minmax(0,1fr)] gap-3 w-full lg:w-auto lg:min-w-[27rem]">
          <Field label="Severity">
            <Select
              value={includeInfo ? "WITH_INFO" : kindFilter}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "WITH_INFO") {
                  setKindFilter("ALL");
                  onIncludeInfoChange(true);
                } else {
                  onIncludeInfoChange(false);
                  setKindFilter(v as any);
                }
              }}
            >
              <option value="ALL">Critical + warning</option>
              <option value="critical">Critical only</option>
              <option value="normal">Warning only</option>
              <option value="WITH_INFO">All incl. ACC / online</option>
            </Select>
          </Field>
          <Field label="Search alarms">
            <div className="relative">
              <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Bus or alarm name"
                autoComplete="off"
                className="pl-9"
              />
            </div>
          </Field>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Lagaam does not send snapshots for these recorder alarms. Use <span className="font-medium text-foreground">View recording</span> to inspect the bus video around the alarm time.
      </p>

      {loading && alarms.length === 0 ? (
        <div className="space-y-3" aria-busy>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ShieldAlert className="w-5 h-5" />}
            title={alarms.length === 0 ? "No active Lagaam alarms" : "No alarms match"}
            action={
              !includeInfo && alarms.length === 0 ? (
                <Button variant="secondary" onClick={() => onIncludeInfoChange(true)}>
                  Show routine events (ACC / online)
                </Button>
              ) : undefined
            }
          >
            {alarms.length === 0
              ? "Critical and warning alarms from bus recorders appear here automatically."
              : "Adjust filters or search to view other alarms."}
          </EmptyState>
        </Card>
      ) : (
        <ul className="space-y-3">
          {filtered.map((a) => {
            const kb = KIND_BADGE[a.kind];
            const st = STATUS_BADGE[a.status];
            const dt = istDateAndTime(a.alarmAt);
            const hasGps = a.latitude != null && a.longitude != null && (a.latitude !== 0 || a.longitude !== 0);
            const recHref =
              a.busId != null && dt
                ? `/transport-manager/buses/${a.busId}?tab=recordings&date=${encodeURIComponent(dt.date)}&at=${encodeURIComponent(dt.hhmm)}`
                : a.busId != null
                  ? `/transport-manager/buses/${a.busId}?tab=recordings`
                  : null;
            return (
              <li key={a.guid}>
                <Card>
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={kb.tone}>{kb.label}</Badge>
                        <Badge tone={st.tone} dot>{st.label}</Badge>
                      </div>
                      <p className="text-sm font-semibold text-foreground">{a.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {a.busNumber != null ? `Bus ${a.busNumber}` : "Unlinked recorder"}
                        {a.registrationNo ? ` (${a.registrationNo})` : ""}
                        {dt ? ` · ${dt.date} ${dt.hhmm} IST` : ""}
                      </p>
                      {hasGps && (
                        <p className="inline-flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                          <MapPin aria-hidden className="w-3.5 h-3.5" />
                          {a.latitude!.toFixed(4)}, {a.longitude!.toFixed(4)}
                          <a
                            href={`https://maps.google.com/?q=${a.latitude},${a.longitude}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-primary hover:underline"
                          >
                            View map <ExternalLink aria-hidden className="w-3 h-3" />
                          </a>
                        </p>
                      )}
                      {a.status === "RESOLVED" && (
                        <p className="text-xs text-foreground bg-subtle border border-border rounded-xl px-3 py-2">
                          <span className="font-semibold">{a.resolutionKind ? RESOLUTION_TEXT[a.resolutionKind] : "Resolved"}</span>
                          {a.resolvedBy ? ` · ${a.resolvedBy}` : ""}
                          {a.resolutionNotes ? ` — ${a.resolutionNotes}` : ""}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap sm:flex-col gap-2 shrink-0 sm:min-w-[10.5rem]">
                      {recHref && (
                        <Link
                          href={recHref}
                          className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl border border-border bg-background hover:bg-subtle text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Film aria-hidden className="w-4 h-4" /> View recording
                        </Link>
                      )}
                      {a.status === "OPEN" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={busyGuid === a.guid}
                          onClick={() => submitPatch(a, "ACKNOWLEDGED")}
                        >
                          Acknowledge
                        </Button>
                      )}
                      {a.status !== "RESOLVED" && (
                        <Button
                          variant="success"
                          size="sm"
                          disabled={busyGuid === a.guid}
                          onClick={() => {
                            setResolving(a);
                            setResKind(a.kind === "critical" ? "HARDWARE_ISSUE" : "ACKNOWLEDGED_ISSUE");
                            setResNotes("");
                          }}
                        >
                          <CheckCircle2 aria-hidden className="w-4 h-4" /> Resolve
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      <Sheet
        open={Boolean(resolving)}
        onClose={() => setResolving(null)}
        title="Resolve Lagaam alarm"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setResolving(null)}>Cancel</Button>
            <Button
              variant="success"
              loading={Boolean(resolving && busyGuid === resolving.guid)}
              onClick={() => resolving && submitPatch(resolving, "RESOLVED", resKind, resNotes)}
            >
              Resolve and close
            </Button>
          </div>
        }
      >
        {resolving && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {resolving.name} · {resolving.busNumber != null ? `Bus ${resolving.busNumber}` : "Recorder"}
            </p>
            <Field label="Outcome">
              <Select value={resKind} onChange={(e) => setResKind(e.target.value as MdvrAlarmResolutionKind)}>
                {RESOLUTION_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </Select>
            </Field>
            <Field label="Notes (optional)">
              <Textarea rows={3} value={resNotes} onChange={(e) => setResNotes(e.target.value)} />
            </Field>
          </div>
        )}
      </Sheet>
    </div>
  );
}

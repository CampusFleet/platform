"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Armchair, CheckCircle2, Eye, EyeOff, Package, Search, UserRound, Video } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Segmented, Select, Sheet, Skeleton, Textarea, useToast } from "@/components/ui";
import {
  objectLabelText,
  type AlertStatus,
  type SeatAlertResolutionKind,
} from "@/lib/mdvr/seat-check-rules";

export interface SeatAlertItem {
  id: string;
  busId: number;
  busNumber: number | null;
  registrationNo: string | null;
  routeName: string | null;
  shiftName: string | null;
  channel: string;
  alertKind: "UNMARKED_RIDER" | "NON_HUMAN_OBJECT" | "CAMERA_MOVED";
  seats: string[];
  objectLabels: Record<string, string> | null;
  hasEvidence: boolean;
  overlayBoxes: {
    seats?: Record<string, [number, number, number, number]>;
    people?: [number, number, number, number][];
    bags?: { box: [number, number, number, number]; label: string; score: number }[];
  } | null;
  peopleCount: number | null;
  status: AlertStatus;
  resolutionKind: SeatAlertResolutionKind | null;
  resolutionNotes: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  detectedAt: string;
}

const KIND_LABEL: Record<SeatAlertItem["alertKind"], string> = {
  UNMARKED_RIDER: "Unmarked rider",
  NON_HUMAN_OBJECT: "Non-human / object",
  CAMERA_MOVED: "Camera moved",
};

const RESOLUTION_OPTIONS: { value: SeatAlertResolutionKind; label: string; hint: string }[] = [
  { value: "NON_HUMAN_OBJECT", label: "Non-human object", hint: "Bag, jacket, shadow, or empty seat." },
  { value: "STUDENT_BOARDED", label: "Rider boarded / marked", hint: "Confirmed rider asked to scan or marked manually." },
  { value: "FALSE_ALARM", label: "False alarm", hint: "Camera misread the seat." },
  { value: "CAMERA_ISSUE", label: "Camera issue / moved", hint: "View shifted or needs recalibration." },
  { value: "OTHER", label: "Other", hint: "Describe below." },
];

const RESOLUTION_TEXT: Record<SeatAlertResolutionKind, string> = {
  NON_HUMAN_OBJECT: "Non-human object",
  STUDENT_BOARDED: "Rider boarded / marked",
  FALSE_ALARM: "False alarm",
  CAMERA_ISSUE: "Camera issue",
  OTHER: "Resolved",
};

const STATUS_BADGE: Record<AlertStatus, { tone: "red" | "amber" | "green"; label: string }> = {
  OPEN: { tone: "red", label: "Open" },
  ACKNOWLEDGED: { tone: "amber", label: "Acknowledged" },
  RESOLVED: { tone: "green", label: "Resolved" },
};

interface SeatOccupant {
  name: string;
  photoUrl: string | null;
}

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("") || "?";
}

function ProofViewer({ alert }: { alert: SeatAlertItem }) {
  const [showBoxes, setShowBoxes] = useState(true);
  const [imgFailed, setImgFailed] = useState(false);
  const [selectedSeat, setSelectedSeat] = useState<string | null>(null);
  const [occupantLoading, setOccupantLoading] = useState(false);
  const [occupant, setOccupant] = useState<SeatOccupant | null | undefined>(undefined);
  const [occupantError, setOccupantError] = useState<string | null>(null);
  const [portraitFailed, setPortraitFailed] = useState(false);

  if (!alert.hasEvidence) {
    return <p className="text-xs text-muted-foreground">Proof photo not stored or expired (kept 30 days).</p>;
  }

  const seats = Object.entries(alert.overlayBoxes?.seats ?? {});
  const flaggedSet = new Set(alert.seats);
  const checkedSeats = seats.filter(([code]) => !flaggedSet.has(code));
  const flaggedSeats = seats.filter(([code]) => flaggedSet.has(code));
  const people = alert.overlayBoxes?.people ?? [];
  const bags = alert.overlayBoxes?.bags ?? [];
  const isObj = alert.alertKind === "NON_HUMAN_OBJECT";

  const openSeat = async (code: string) => {
    setSelectedSeat(code);
    setOccupant(undefined);
    setOccupantError(null);
    setPortraitFailed(false);
    setOccupantLoading(true);
    try {
      const r = await fetch(`/api/transport-manager/seat-alerts/${encodeURIComponent(alert.id)}/seat?code=${encodeURIComponent(code)}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not load seat assignment.");
      setOccupant(d.occupant ?? null);
    } catch (e) {
      setOccupantError((e as Error).message || "Could not load seat assignment.");
      setOccupant(null);
    } finally {
      setOccupantLoading(false);
    }
  };

  return (
    <details className="pt-1">
      <summary className="inline-flex items-center min-h-11 text-sm font-medium text-primary cursor-pointer select-none rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        View proof photo (access is logged)
      </summary>
      <div className="mt-2 space-y-2 max-w-xl">
        {imgFailed ? (
          <Alert tone="info">Proof photo is unavailable or has expired.</Alert>
        ) : (
          <div className="relative w-full overflow-hidden rounded-xl border border-border bg-black">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/transport-manager/seat-alerts/${alert.id}/evidence`}
              alt={`Cabin camera proof for Bus ${alert.busNumber ?? alert.busId} ${alert.channel}`}
              onError={() => setImgFailed(true)}
              className="block w-full h-auto"
            />
            {showBoxes && (seats.length > 0 || people.length > 0 || bags.length > 0) && (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 w-full h-full"
              >
                {people.map(([x1, y1, x2, y2], idx) => (
                  <rect
                    key={`p-${idx}`}
                    x={x1 * 100}
                    y={y1 * 100}
                    width={(x2 - x1) * 100}
                    height={(y2 - y1) * 100}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="0.6"
                  />
                ))}
                {bags.map((b, idx) => (
                  <rect
                    key={`b-${idx}`}
                    x={b.box[0] * 100}
                    y={b.box[1] * 100}
                    width={(b.box[2] - b.box[0]) * 100}
                    height={(b.box[3] - b.box[1]) * 100}
                    fill="rgba(245, 158, 11, 0.12)"
                    stroke="#f59e0b"
                    strokeWidth="0.7"
                    strokeDasharray="1.5 1"
                  />
                ))}
                {checkedSeats.map(([code, [x1, y1, x2, y2]]) => {
                  const sel = selectedSeat === code;
                  return (
                    <rect
                      key={`c-${code}`}
                      x={x1 * 100}
                      y={y1 * 100}
                      width={(x2 - x1) * 100}
                      height={(y2 - y1) * 100}
                      fill={sel ? "rgba(168, 85, 247, 0.25)" : "rgba(255, 255, 255, 0.04)"}
                      stroke={sel ? "#a855f7" : "rgba(255,255,255,0.5)"}
                      strokeWidth={sel ? "0.9" : "0.35"}
                      role="button"
                      tabIndex={0}
                      aria-label={`Seat ${code}`}
                      onClick={() => void openSeat(code)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          void openSeat(code);
                        }
                      }}
                      className="pointer-events-auto cursor-pointer outline-none"
                    >
                      <title>Seat {code} — click to view assigned student</title>
                    </rect>
                  );
                })}
                {flaggedSeats.map(([code, [x1, y1, x2, y2]]) => {
                  const sel = selectedSeat === code;
                  return (
                    <g
                      key={`s-${code}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`Flagged seat ${code}`}
                      onClick={() => void openSeat(code)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          void openSeat(code);
                        }
                      }}
                      className="pointer-events-auto cursor-pointer outline-none"
                    >
                      <title>Seat {code} — click to view assigned student</title>
                      <rect
                        x={x1 * 100}
                        y={y1 * 100}
                        width={(x2 - x1) * 100}
                        height={(y2 - y1) * 100}
                        fill={sel ? "rgba(168, 85, 247, 0.28)" : isObj ? "rgba(245, 158, 11, 0.18)" : "rgba(239, 68, 68, 0.18)"}
                        stroke={sel ? "#a855f7" : isObj ? "#f59e0b" : "#ef4444"}
                        strokeWidth={sel ? "1.1" : "0.9"}
                      />
                      <text
                        x={x1 * 100 + 0.6}
                        y={Math.max(4, y1 * 100 + 3.6)}
                        fill="#ffffff"
                        fontSize="3.4"
                        fontWeight="700"
                        style={{ paintOrder: "stroke", stroke: "rgba(0,0,0,0.8)", strokeWidth: 0.9 }}
                      >
                        {code}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Button variant="secondary" size="sm" onClick={() => setShowBoxes((v) => !v)}>
            {showBoxes ? <EyeOff aria-hidden className="w-4 h-4" /> : <Eye aria-hidden className="w-4 h-4" />}
            {showBoxes ? "Hide boxes" : "Show boxes"}
          </Button>
          {checkedSeats.length > 0 && (
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-sm border border-muted-foreground" /> {seats.length} checked
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2.5 h-2.5 rounded-sm border-2 border-red-500" /> Flagged seat ({alert.seats.length})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2.5 h-2.5 rounded-sm border-2 border-sky-400" /> Person
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2.5 h-2.5 rounded-sm border-2 border-amber-500" /> Bag / object
          </span>
        </div>
        {showBoxes && seats.length > 0 && (
          <p className="text-xs text-muted-foreground">Tap any seat box to view the student assigned to that seat.</p>
        )}
      </div>

      <Sheet
        open={Boolean(selectedSeat)}
        onClose={() => setSelectedSeat(null)}
        title={selectedSeat ? `Seat ${selectedSeat}` : "Seat"}
        className="sm:max-w-xs"
      >
        {occupantLoading ? (
          <div className="flex flex-col items-center gap-3 py-4" aria-busy>
            <Skeleton className="w-40 h-40 rounded-2xl" />
            <Skeleton className="w-36 h-5 rounded-lg" />
          </div>
        ) : occupantError ? (
          <Alert tone="danger">{occupantError}</Alert>
        ) : occupant ? (
          <div className="flex flex-col items-center gap-3 py-3 text-center">
            {occupant.photoUrl && !portraitFailed ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={occupant.photoUrl}
                alt={occupant.name}
                onError={() => setPortraitFailed(true)}
                className="w-44 h-44 object-cover rounded-2xl border border-border bg-subtle"
              />
            ) : (
              <div className="w-44 h-44 rounded-2xl border border-border bg-subtle flex items-center justify-center text-3xl font-semibold text-muted-foreground">
                {initialsOf(occupant.name)}
              </div>
            )}
            <p className="text-base font-semibold text-foreground">{occupant.name}</p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground">
            <UserRound aria-hidden className="w-8 h-8" />
            <p>No student assigned to seat {selectedSeat}.</p>
          </div>
        )}
      </Sheet>
    </details>
  );
}

export function SecuritySeatAlertsTab({
  alerts,
  loading,
  migrationRequired,
  onUpdated,
}: {
  alerts: SeatAlertItem[];
  loading: boolean;
  migrationRequired?: boolean;
  onUpdated: (updated: SeatAlertItem) => void;
}) {
  const toast = useToast();
  const [statusFilter, setStatusFilter] = useState<AlertStatus | "ALL">("ALL");
  const [kindFilter, setKindFilter] = useState<SeatAlertItem["alertKind"] | "ALL">("ALL");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resolving, setResolving] = useState<SeatAlertItem | null>(null);
  const [resKind, setResKind] = useState<SeatAlertResolutionKind>("NON_HUMAN_OBJECT");
  const [resNotes, setResNotes] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alerts.filter((a) => {
      if (statusFilter !== "ALL" && a.status !== statusFilter) return false;
      if (kindFilter !== "ALL" && a.alertKind !== kindFilter) return false;
      if (q) {
        const hay = [
          a.busNumber != null ? `bus ${a.busNumber}` : "",
          a.registrationNo ?? "",
          a.routeName ?? "",
          a.shiftName ?? "",
          a.channel,
          ...a.seats,
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [alerts, statusFilter, kindFilter, search]);

  const submitPatch = async (alert: SeatAlertItem, status: AlertStatus, resolutionKind?: SeatAlertResolutionKind, resolutionNotes?: string) => {
    setBusyId(alert.id);
    try {
      const r = await fetch(`/api/transport-manager/seat-alerts/${encodeURIComponent(alert.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status, resolutionKind, resolutionNotes: resolutionNotes || undefined }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not update seat alert.");
      onUpdated({ ...alert, ...d.alert });
      toast(status === "RESOLVED" ? "Seat alert resolved." : "Seat alert updated.", { tone: "success" });
      setResolving(null);
      setResNotes("");
    } catch (e) {
      toast((e as Error).message || "Could not update seat alert.", { tone: "error" });
    } finally {
      setBusyId(null);
    }
  };

  if (migrationRequired) {
    return (
      <Alert tone="warning" title="Database migration needed">
        Apply migration <code>20261222_security_seat_alerts_and_alarms.sql</code> to start recording seat alerts and proof photos.
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <Segmented<AlertStatus | "ALL">
          label="Seat alert status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: "ALL", label: "All" },
            { value: "OPEN", label: "Open" },
            { value: "ACKNOWLEDGED", label: "Acknowledged" },
            { value: "RESOLVED", label: "Resolved" },
          ]}
        />
        <div className="grid grid-cols-1 sm:grid-cols-[12rem_minmax(0,1fr)] gap-3 w-full lg:w-auto lg:min-w-[28rem]">
          <Field label="Alert type">
            <Select value={kindFilter} onChange={(e) => setKindFilter(e.target.value as any)}>
              <option value="ALL">All types</option>
              <option value="UNMARKED_RIDER">Unmarked rider</option>
              <option value="NON_HUMAN_OBJECT">Non-human / object</option>
              <option value="CAMERA_MOVED">Camera moved</option>
            </Select>
          </Field>
          <Field label="Search seat alerts">
            <div className="relative">
              <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Bus, seat, or route"
                autoComplete="off"
                className="pl-9"
              />
            </div>
          </Field>
        </div>
      </div>

      {loading && alerts.length === 0 ? (
        <div className="space-y-3" aria-busy>
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-36 rounded-2xl" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Armchair className="w-5 h-5" />}
            title={alerts.length === 0 ? "No seat alerts yet" : "No seat alerts match"}
            action={
              statusFilter !== "ALL" || kindFilter !== "ALL" || search ? (
                <Button variant="secondary" onClick={() => { setStatusFilter("ALL"); setKindFilter("ALL"); setSearch(""); }}>
                  Clear filters
                </Button>
              ) : undefined
            }
          >
            {alerts.length === 0
              ? "When a seat camera spots an unmarked rider, bag/non-human object, or camera shift for 2 checks in a row during a trip, it appears here with its proof photo."
              : "Change the filters or search to view other alerts."}
          </EmptyState>
        </Card>
      ) : (
        <ul className="space-y-3">
          {filtered.map((a) => {
            const st = STATUS_BADGE[a.status];
            const isObj = a.alertKind === "NON_HUMAN_OBJECT";
            const seatSummary = a.seats
              .map((code) => {
                const lbl = a.objectLabels?.[code];
                return lbl ? `${code} (${objectLabelText(lbl)})` : code;
              })
              .join(", ");
            return (
              <li key={a.id}>
                <Card>
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={a.alertKind === "UNMARKED_RIDER" ? "red" : "amber"}>{KIND_LABEL[a.alertKind]}</Badge>
                        <Badge tone={st.tone} dot>{st.label}</Badge>
                        <Badge tone="neutral">{a.channel}</Badge>
                        {a.peopleCount != null && <Badge tone="blue">{a.peopleCount} people in view</Badge>}
                      </div>
                      <p className="text-sm font-semibold text-foreground">
                        {a.busNumber != null ? `Bus ${a.busNumber}` : "Bus"}
                        {a.registrationNo ? <span className="font-normal text-muted-foreground"> ({a.registrationNo})</span> : null}
                        {a.routeName ? <span className="font-normal text-muted-foreground"> · {a.routeName}</span> : null}
                        {a.shiftName ? <span className="font-normal text-muted-foreground"> · {a.shiftName}</span> : null}
                      </p>
                      {seatSummary && (
                        <p className="text-sm text-foreground">
                          Seat{a.seats.length === 1 ? "" : "s"}: <span className="font-semibold tabular-nums">{seatSummary}</span>
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground">
                        {new Date(a.detectedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })} IST
                      </p>
                      <ProofViewer alert={a} />
                      {a.status === "RESOLVED" && (
                        <p className="text-xs text-foreground bg-subtle border border-border rounded-xl px-3 py-2">
                          <span className="font-semibold">{a.resolutionKind ? RESOLUTION_TEXT[a.resolutionKind] : "Resolved"}</span>
                          {a.resolvedBy ? ` · ${a.resolvedBy}` : ""}
                          {a.resolutionNotes ? ` — ${a.resolutionNotes}` : ""}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap sm:flex-col gap-2 shrink-0 sm:min-w-[11rem]">
                      {a.status !== "RESOLVED" && a.alertKind !== "CAMERA_MOVED" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={busyId === a.id}
                          onClick={() => submitPatch(a, "RESOLVED", "NON_HUMAN_OBJECT", isObj ? "Confirmed non-human object." : "Confirmed no rider — non-human object on seat.")}
                        >
                          <Package aria-hidden className="w-4 h-4" /> Mark non-human
                        </Button>
                      )}
                      {a.status !== "RESOLVED" && (
                        <Button
                          variant="success"
                          size="sm"
                          disabled={busyId === a.id}
                          onClick={() => {
                            setResolving(a);
                            setResKind(isObj ? "NON_HUMAN_OBJECT" : a.alertKind === "CAMERA_MOVED" ? "CAMERA_ISSUE" : "STUDENT_BOARDED");
                            setResNotes("");
                          }}
                        >
                          <CheckCircle2 aria-hidden className="w-4 h-4" /> Resolve
                        </Button>
                      )}
                      <Link
                        href={`/transport-manager/buses/${a.busId}?tab=live`}
                        className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl border border-border bg-background hover:bg-subtle text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Video aria-hidden className="w-4 h-4" /> Live camera
                      </Link>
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
        title="Resolve seat alert"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setResolving(null)}>Cancel</Button>
            <Button
              variant="success"
              loading={Boolean(resolving && busyId === resolving.id)}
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
              Bus {resolving.busNumber ?? resolving.busId} · {resolving.channel}
              {resolving.seats.length ? ` · Seat${resolving.seats.length === 1 ? "" : "s"} ${resolving.seats.join(", ")}` : ""}
            </p>
            <Field label="Resolution reason">
              <Select value={resKind} onChange={(e) => setResKind(e.target.value as SeatAlertResolutionKind)}>
                {RESOLUTION_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label} — {o.hint}</option>
                ))}
              </Select>
            </Field>
            <Field label="Notes (optional)" hint="For example: black backpack left on seat 2C; student checked in late.">
              <Textarea rows={3} value={resNotes} onChange={(e) => setResNotes(e.target.value)} />
            </Field>
          </div>
        )}
      </Sheet>
    </div>
  );
}

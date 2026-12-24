"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Camera, ExternalLink, Radio, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Segmented, Select, Sheet, Skeleton, Stat, Textarea, useToast } from "@/components/ui";
import { SecurityIncidentCard } from "./SecurityIncidentCard";
import { SecuritySeatAlertsTab, type SeatAlertItem } from "./SecuritySeatAlertsTab";
import type { BusSecurityIncident, IncidentStatus, SecuritySeverity } from "@/lib/types";
import { useAttendancePolicy, PolicyStandbyScreen } from "@/lib/attendance";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TM_SECURITY_TOUR_ID, tmSecurityTourSteps } from "@/lib/tours/transport-manager";
import { guideHref } from "@/lib/guides/guide-href";

type SecurityTab = "seats" | "door";

interface FaceScanItem {
  id: string;
  studentName: string;
  busId: number | null;
  busNumber: number | null;
  registrationNo: string | null;
  channel: string | null;
  distance: number | null;
  autoDetected?: boolean;
  hasEvidence?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  status: string;
  timestamp: string;
}

interface SecurityIncidentsCenterViewProps {
  initialIncidents?: BusSecurityIncident[];
}

export function SecurityIncidentsCenterView({
  initialIncidents = [],
}: SecurityIncidentsCenterViewProps) {
  const { mode } = useAttendancePolicy();
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = searchParams.get("tab");
  const initialTab: SecurityTab = rawTab === "door" || rawTab === "seats" ? rawTab : "seats";
  const [activeTab, setActiveTab] = useState<SecurityTab>(initialTab);

  const [incidents, setIncidents] = useState<BusSecurityIncident[]>(initialIncidents);
  const [loading, setLoading] = useState<boolean>(false);
  const [seatAlerts, setSeatAlerts] = useState<SeatAlertItem[]>([]);
  const [seatLoading, setSeatLoading] = useState<boolean>(false);
  const [seatMigrationReq, setSeatMigrationReq] = useState<boolean>(false);
  const [faceScans, setFaceScans] = useState<FaceScanItem[]>([]);
  const [faceScansLoading, setFaceScansLoading] = useState<boolean>(false);

  const [statusFilter, setStatusFilter] = useState<IncidentStatus | "ALL">("ALL");
  const [severityFilter, setSeverityFilter] = useState<SecuritySeverity | "ALL">("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedIncidentForResolution, setSelectedIncidentForResolution] = useState<BusSecurityIncident | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState<string>("");
  const [falseAlert, setFalseAlert] = useState<boolean>(false);
  const [isSubmittingResolution, setIsSubmittingResolution] = useState<boolean>(false);
  const toast = useToast();

  useEffect(() => {
    if (rawTab === "seats" || rawTab === "door") {
      setActiveTab(rawTab);
    }
  }, [rawTab]);

  const switchTab = (next: SecurityTab) => {
    setActiveTab(next);
    router.replace(`/transport-manager/security?tab=${next}`, { scroll: false });
  };

  const fetchIncidents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/transport-manager/incidents?limit=100");
      if (!res.ok) throw new Error("Failed to load incidents");
      const data = await res.json();
      if (data.success && Array.isArray(data.incidents)) {
        setIncidents(data.incidents);
      }
    } catch (err: any) {
      console.error("Error fetching incidents:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchSeatAlerts = useCallback(async () => {
    setSeatLoading(true);
    try {
      const res = await fetch("/api/transport-manager/seat-alerts?limit=100", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load seat alerts");
      const data = await res.json();
      if (data.success && Array.isArray(data.alerts)) {
        setSeatAlerts(data.alerts);
        setSeatMigrationReq(Boolean(data.migrationRequired));
      }
    } catch (err: any) {
      console.error("Error fetching seat alerts:", err);
    } finally {
      setSeatLoading(false);
    }
  }, []);

  const fetchFaceScans = useCallback(async () => {
    setFaceScansLoading(true);
    try {
      const res = await fetch("/api/transport-manager/face-scans?limit=20", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data.success && Array.isArray(data.scans)) {
        setFaceScans(data.scans);
      }
    } catch {
      /* keep previous list */
    } finally {
      setFaceScansLoading(false);
    }
  }, []);

  const refreshAll = useCallback(() => {
    void fetchSeatAlerts();
    void fetchIncidents();
    void fetchFaceScans();
  }, [fetchSeatAlerts, fetchIncidents, fetchFaceScans]);

  useEffect(() => {
    void fetchSeatAlerts();
    void fetchFaceScans();
    if (initialIncidents.length === 0) {
      void fetchIncidents();
    }

    // Cross-device live updates (Server-Sent Events); slow polling stays as a safety net.
    let source: EventSource | null = null;
    try {
      if (typeof window !== "undefined" && "EventSource" in window) {
        source = new EventSource("/api/ops/stream");
        const refresh = () => {
          void fetchIncidents();
          void fetchSeatAlerts();
          void fetchFaceScans();
        };
        source.addEventListener("INCIDENT", refresh);
        source.addEventListener("INCIDENT_RESOLVED", refresh);
      }
    } catch {
      // SSE unavailable: polling below still works
    }

    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchSeatAlerts();
        void fetchIncidents();
        void fetchFaceScans();
      }
    }, 30000);
    return () => {
      clearInterval(interval);
      source?.close();
    };
  }, [fetchIncidents, fetchSeatAlerts, fetchFaceScans, initialIncidents.length]);

  // Unified KPIs
  const stats = useMemo(() => {
    const openSeats = seatAlerts.filter((a) => a.status !== "RESOLVED");
    const openUnmarked = openSeats.filter((a) => a.alertKind === "UNMARKED_RIDER").length;
    const openObjects = openSeats.filter((a) => a.alertKind === "NON_HUMAN_OBJECT").length;
    const activeDoor = incidents.filter((i) => i.status !== "RESOLVED").length;
    const resolvedTotal =
      seatAlerts.filter((a) => a.status === "RESOLVED").length +
      incidents.filter((i) => i.status === "RESOLVED").length;

    return {
      openSeats: openSeats.length,
      openUnmarked,
      openObjects,
      activeDoor,
      resolvedTotal,
    };
  }, [seatAlerts, incidents]);

  // Filtered List
  const filteredIncidents = useMemo(() => {
    return incidents.filter((incident) => {
      if (statusFilter !== "ALL" && incident.status !== statusFilter) return false;
      if (severityFilter !== "ALL" && incident.severity !== severityFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchBus = String(incident.busNumber || incident.busId).toLowerCase().includes(q);
        const matchStop = (incident.stopName || "").toLowerCase().includes(q);
        const matchType = incident.incidentType.toLowerCase().includes(q);
        if (!matchBus && !matchStop && !matchType) return false;
      }
      return true;
    });
  }, [incidents, statusFilter, severityFilter, searchQuery]);

  // Only when the security centre is on and the first load has finished (no skeleton).
  useAutoTour(TM_SECURITY_TOUR_ID, tmSecurityTourSteps, (mode === "FACE_ID" || mode === "ALL") && !(loading && incidents.length === 0));

  const handleUpdateStatus = async (
    incidentId: string,
    targetStatus: IncidentStatus,
    notes?: string,
    markFalseAlert?: boolean
  ) => {
    try {
      const res = await fetch(`/api/transport-manager/incidents/${incidentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: targetStatus,
          resolutionNotes: notes,
          ...(markFalseAlert !== undefined ? { falseAlert: markFalseAlert } : {}),
        }),
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.message || "Failed to update incident status");
      }

      const updated = await res.json();
      toast(`Incident ${targetStatus === "RESOLVED" ? "resolved" : "acknowledged"}.`, { tone: "success" });

      // Refresh list
      setIncidents((prev) =>
        prev.map((item) => (item.id === incidentId ? updated.incident : item))
      );
      setSelectedIncidentForResolution(null);
      setResolutionNotes("");
      setFalseAlert(false);
    } catch (err: any) {
      toast(err.message || "Could not update the incident.", { tone: "error" });
    }
  };

  const handleDispatchDriverNotice = async (incident: BusSecurityIncident) => {
    // Server notification + push to the driver of this bus today (the screen says so only when it went out).
    try {
      const res = await fetch(`/api/transport-manager/incidents/${encodeURIComponent(String(incident.id))}/alert-driver`, { method: "POST" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not alert the driver.");
      toast(d.message || "Alert sent.", { tone: d.sent ? "success" : "error" });
    } catch (e) {
      toast((e as Error).message || "Could not alert the driver.", { tone: "error" });
    }
  };
  const target = selectedIncidentForResolution;
  const anyLoading = loading || seatLoading || faceScansLoading;
  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <PageHeader
        title="Security"
        description="Seat checks and face-camera alerts."
        info={{ text: "Each alert has proof photos, and you can track it until it's resolved.", href: guideHref("transport_manager") }}
        actions={
          <>
            <Button variant="secondary" onClick={refreshAll} loading={anyLoading}>
              {!anyLoading && <RefreshCw aria-hidden className="w-4 h-4" />} Refresh
            </Button>
            <Link
              href="/transport-manager/live"
              className="inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Radio aria-hidden className="w-4 h-4" /> Live fleet
            </Link>
          </>
        }
      />

      <div data-tour="tm-security-stats" className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Unmarked riders" value={stats.openUnmarked} hint="Open seat alerts" />
        <Stat label="Non-human / bag" value={stats.openObjects} hint="Open object alerts" />
        <Stat label="Face camera open" value={stats.activeDoor} hint="Face ID alerts" />
        <Stat label="Resolved" value={stats.resolvedTotal} hint="Closed alerts" />
      </div>

      <Segmented<SecurityTab>
        label="Security sections"
        value={activeTab}
        onChange={switchTab}
        options={[
          { value: "seats", label: `Seat checks (${stats.openSeats})` },
          { value: "door", label: `Face camera (${stats.activeDoor})` },
        ]}
      />

      {activeTab === "seats" && (
        <SecuritySeatAlertsTab
          alerts={seatAlerts}
          loading={seatLoading}
          migrationRequired={seatMigrationReq}
          onUpdated={(updated) => setSeatAlerts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)))}
        />
      )}

      {activeTab === "door" && (mode !== "FACE_ID" && mode !== "ALL" ? (
        <PolicyStandbyScreen
          pageTitle="Face camera"
          pageFeature="Face-camera Face ID alerts for people not on the roster"
          requiredModeDescription="Face-camera alerts work when the boarding mode is set to Face ID or All methods."
          activeMode={mode}
          returnHref="/transport-manager"
          returnLabel="Back to transport manager"
        />
      ) : (
        <div className="space-y-4">
          <Card>
            <CardHeader
              icon={<Camera className="w-5 h-5" />}
              title="Recent face-camera check-ins"
              subtitle="Students boarded by the face camera."
              info={{ text: "Students are boarded automatically when the bus slows below 10 km/h, or when they tap “I'm in front of the camera”.", href: guideHref("transport_manager") }}
            />
            {faceScansLoading && faceScans.length === 0 ? (
              <Skeleton className="h-20 rounded-xl" />
            ) : faceScans.length === 0 ? (
              <p className="text-sm text-muted-foreground">No bus-camera face check-ins recorded yet.</p>
            ) : (
              <ul className="divide-y divide-border">
                {faceScans.map((s) => {
                  const hasGps = s.latitude != null && s.longitude != null && (s.latitude !== 0 || s.longitude !== 0);
                  return (
                    <li key={s.id} className="py-3 space-y-2 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-semibold text-foreground">{s.studentName}</span>
                          <span className="text-muted-foreground">
                            {s.busNumber != null ? ` · Bus ${s.busNumber}` : ""}
                            {s.registrationNo ? ` (${s.registrationNo})` : ""}
                            {s.channel ? ` · ${s.channel}` : ""}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <Badge tone={s.autoDetected ? "blue" : "green"}>{s.autoDetected ? "Auto-boarded" : "Verified"}</Badge>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {new Date(s.timestamp).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })} IST
                          </span>
                        </div>
                      </div>
                      {s.hasEvidence && (
                        <details>
                          <summary className="inline-flex items-center min-h-9 text-xs font-medium text-primary cursor-pointer select-none rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            View face-camera photo (access is logged)
                          </summary>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={`/api/transport-manager/face-scans/${encodeURIComponent(s.id)}/evidence`}
                            alt={`Face camera check-in photo for ${s.studentName}`}
                            loading="lazy"
                            className="mt-2 w-40 h-40 object-cover rounded-xl border border-border bg-subtle"
                          />
                        </details>
                      )}
                      {hasGps && (
                        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground font-mono">
                          GPS: {s.latitude!.toFixed(4)}, {s.longitude!.toFixed(4)}
                          <a
                            href={`https://www.google.com/maps?q=${s.latitude},${s.longitude}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-sans text-primary hover:underline inline-flex items-center gap-1"
                          >
                            View map <ExternalLink aria-hidden className="w-3 h-3" />
                          </a>
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <div data-tour="tm-security-filters" className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <Segmented<IncidentStatus | "ALL">
          label="Incident status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={(["ALL", "ACTIVE", "ACKNOWLEDGED", "RESOLVED"] as const).map((tab) => ({
            value: tab,
            label: tab === "ALL" ? "All" : tab === "ACTIVE" ? "Open" : tab.charAt(0) + tab.slice(1).toLowerCase(),
          }))}
        />
        <div className="grid grid-cols-1 sm:grid-cols-[10rem_minmax(0,1fr)] gap-3 w-full lg:w-auto lg:min-w-[28rem]">
          <Field label="Severity">
            <Select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value as any)}>
              <option value="ALL">All severities</option>
              <option value="CRITICAL">Critical</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </Select>
          </Field>
          <Field label="Search incidents">
            <div className="relative">
              <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                type="search"
                placeholder="Bus, stop or type"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                autoComplete="off"
                className="pl-9"
              />
            </div>
          </Field>
        </div>
      </div>

      {loading && incidents.length === 0 ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-36 rounded-2xl" />
          ))}
        </div>
      ) : filteredIncidents.length === 0 ? (
        <Card>
          <EmptyState
            icon={<ShieldCheck className="w-5 h-5" />}
            title={incidents.length === 0 ? "No security incidents" : "No incidents match"}
            action={
              statusFilter !== "ALL" || severityFilter !== "ALL" || searchQuery ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setStatusFilter("ALL");
                    setSeverityFilter("ALL");
                    setSearchQuery("");
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          >
            {incidents.length === 0
              ? "Face cameras have not flagged anyone. New alerts appear here straight away."
              : "Change the filters or search to see other incidents."}
          </EmptyState>
        </Card>
      ) : (
        <ul className="space-y-3">
          {filteredIncidents.map((incident) => (
            <li key={incident.id}>
              <SecurityIncidentCard
                incident={incident}
                onAlertDriver={() => handleDispatchDriverNotice(incident)}
                onAcknowledge={() => handleUpdateStatus(incident.id, "ACKNOWLEDGED")}
                onResolve={() => {
                  setSelectedIncidentForResolution(incident);
                  setResolutionNotes("");
                }}
              />
            </li>
          ))}
        </ul>
      )}
        </div>
      ))}

      <Sheet
        open={Boolean(target)}
        onClose={() => setSelectedIncidentForResolution(null)}
        title="Resolve incident"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setSelectedIncidentForResolution(null)}>
              Cancel
            </Button>
            <Button
              variant="success"
              loading={isSubmittingResolution}
              onClick={async () => {
                if (!target) return;
                setIsSubmittingResolution(true);
                await handleUpdateStatus(target.id, "RESOLVED", resolutionNotes || "Resolved by Transport Manager", falseAlert);
                setIsSubmittingResolution(false);
              }}
            >
              Resolve and close
            </Button>
          </div>
        }
      >
        {target && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Bus {target.busNumber || target.busId} at {target.stopName || "a stop not on record"}.
            </p>
            <Field label="What happened" hint="For example: driver checked the student's ID card; guest faculty; person asked to leave.">
              <Textarea rows={3} value={resolutionNotes} onChange={(e) => setResolutionNotes(e.target.value)} />
            </Field>
            <label className="flex items-start gap-3 p-3 min-h-11 rounded-xl border border-border text-sm text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={falseAlert}
                onChange={(e) => setFalseAlert(e.target.checked)}
                className="mt-0.5 w-5 h-5 shrink-0 accent-primary"
              />
              <span>
                <span className="font-semibold">False alert</span>
                <span className="block text-xs text-muted-foreground">
                  This was an enrolled rider the camera did not recognise. Used for the accuracy metrics.
                </span>
              </span>
            </label>
          </div>
        )}
      </Sheet>
    </div>
  );
}

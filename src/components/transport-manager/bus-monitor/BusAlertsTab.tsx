"use client";

import React, { useState } from "react";
import { CheckCircle2, Clock, MapPin, ShieldAlert, ShieldCheck } from "lucide-react";
import type { BusSecurityIncident, IncidentStatus } from "@/lib/types";
import { Alert, Badge, Button, Card, EmptyState, cn } from "@/components/ui";
const SEVERITY_LABEL: Record<string, string> = { CRITICAL: "Critical", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
const STATUS_LABEL: Record<string, string> = { ACTIVE: "Open", ACKNOWLEDGED: "Acknowledged", RESOLVED: "Resolved" };
const sentence = (v: string) => { const t = v.replace(/_/g, " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };

export function BusAlertsTab({
  busNumber,
  incidents,
  onRefresh,
}: {
  busNumber: number;
  incidents: BusSecurityIncident[];
  onRefresh: () => Promise<void>;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const updateStatus = async (id: string, status: IncidentStatus) => {
    setBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/transport-manager/incidents/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          status,
          resolutionNotes: status === "RESOLVED" ? `Resolved from Bus ${busNumber} Monitor.` : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.message || data?.error || "Failed to update alert.");
      } else {
        await onRefresh();
      }
    } catch (err: any) {
      setError(err?.message || "Network error.");
    } finally {
      setBusyId(null);
    }
  };

  if (incidents.length === 0) {
    return (
      <Card>
        <EmptyState icon={<ShieldCheck className="w-5 h-5" />} title="No security alerts">
          Bus {busNumber} has no recent Face ID, wrong-bus, or intruder incidents.
        </EmptyState>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      {error && (
        <Alert tone="danger" title="Could not update the alert">
          {error}
        </Alert>
      )}

      {incidents.map((inc) => {
        const isCritical = inc.severity === "CRITICAL";
        const isOpen = inc.status !== "RESOLVED";

        return (
          <Card
            key={inc.id}
            className={cn(
              isOpen && isCritical && "border-danger/60"
            )}
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={isCritical ? "red" : "amber"}>{SEVERITY_LABEL[inc.severity] ?? inc.severity}</Badge>
                  <Badge tone="neutral">{sentence(inc.incidentType)}</Badge>
                  <Badge tone={inc.status === "ACTIVE" ? "red" : inc.status === "ACKNOWLEDGED" ? "amber" : "green"} dot>
                    {STATUS_LABEL[inc.status] ?? inc.status}
                  </Badge>
                  {(inc.sightingCount ?? 1) > 1 && (
                    <Badge tone="amber">Seen {inc.sightingCount} times</Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Clock aria-hidden className="w-4 h-4" />
                    {new Date(inc.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin aria-hidden className="w-4 h-4" />
                    {inc.stopName || "Stop location not set"}
                  </span>
                </div>

                {(inc.hasEvidence || (inc.sightings || []).some((x) => x.hasEvidence)) && (
                  <details className="pt-1">
                    <summary className="inline-flex items-center min-h-11 text-sm font-medium text-primary cursor-pointer select-none rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      View capture photo{(inc.sightings || []).length > 1 ? "s" : ""} (access logged)
                    </summary>
                    <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                      {((inc.sightings || []).length
                        ? inc.sightings!
                        : [{ id: "", door: null as string | null, capturedAt: inc.createdAt, hasEvidence: Boolean(inc.hasEvidence) }])
                        .filter((x) => x.hasEvidence)
                        .slice(0, 6)
                        .map((x) => (
                          <figure key={x.id || "main"} className="shrink-0">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`/api/biometrics/evidence/${inc.id}${x.id ? `?sighting=${x.id}` : ""}`}
                              alt="Security capture evidence"
                              className="h-24 w-24 object-cover rounded-xl border border-border bg-subtle"
                            />
                          </figure>
                        ))}
                    </div>
                  </details>
                )}

                {inc.resolutionNotes && (
                  <p className="text-sm text-muted-foreground">Resolution: {inc.resolutionNotes}</p>
                )}
              </div>

              {isOpen && (
                <div className="flex flex-wrap gap-2 shrink-0">
                  {inc.status === "ACTIVE" && (
                    <Button
                      variant="secondary"
                      loading={busyId === inc.id}
                      onClick={() => void updateStatus(inc.id, "ACKNOWLEDGED")}
                    >
                      <ShieldAlert aria-hidden className="w-4 h-4" /> Acknowledge
                    </Button>
                  )}
                  <Button
                    variant="success"
                    loading={busyId === inc.id}
                    onClick={() => void updateStatus(inc.id, "RESOLVED")}
                  >
                    <CheckCircle2 aria-hidden className="w-4 h-4" /> Resolve
                  </Button>
                </div>
              )}
            </div>
          </Card>
        );
      })}
    </div>
  );
}


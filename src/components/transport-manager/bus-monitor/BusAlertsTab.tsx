"use client";

import React, { useState } from "react";
import { CheckCircle2, Clock, MapPin, ShieldAlert, ShieldCheck } from "lucide-react";
import type { BusSecurityIncident, IncidentStatus } from "@/lib/types";
import { Badge, Button, Card, EmptyState, cn } from "@/components/ui";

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
        <EmptyState icon={<ShieldCheck className="w-8 h-8 text-emerald-500" />} title="No security alerts">
          Bus {busNumber} has no recent Face ID, wrong-bus, or intruder incidents.
        </EmptyState>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      {error && (
        <div className="rounded-2xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {incidents.map((inc) => {
        const isCritical = inc.severity === "CRITICAL";
        const isOpen = inc.status !== "RESOLVED";

        return (
          <Card
            key={inc.id}
            className={cn(
              isOpen && isCritical && "border-rose-400 dark:border-rose-800 ring-2 ring-rose-500/10"
            )}
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={isCritical ? "red" : "amber"}>{inc.severity}</Badge>
                  <Badge tone="neutral">{inc.incidentType.replace(/_/g, " ")}</Badge>
                  <Badge tone={inc.status === "ACTIVE" ? "red" : inc.status === "ACKNOWLEDGED" ? "amber" : "green"} dot>
                    {inc.status}
                  </Badge>
                  {(inc.sightingCount ?? 1) > 1 && (
                    <Badge tone="amber">Seen {inc.sightingCount} times</Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-gray-600 dark:text-gray-300">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-gray-400" />
                    {new Date(inc.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-rose-500" />
                    {inc.stopName || "Stop location not set"}
                  </span>
                </div>

                {(inc.hasEvidence || (inc.sightings || []).some((x) => x.hasEvidence)) && (
                  <details className="pt-1">
                    <summary className="text-xs font-bold text-brand-600 dark:text-brand-400 cursor-pointer select-none">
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
                              className="h-24 w-24 object-cover rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-100"
                            />
                          </figure>
                        ))}
                    </div>
                  </details>
                )}

                {inc.resolutionNotes && (
                  <p className="text-xs text-gray-500 italic">Resolution: {inc.resolutionNotes}</p>
                )}
              </div>

              {isOpen && (
                <div className="flex flex-wrap gap-2 shrink-0">
                  {inc.status === "ACTIVE" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={busyId === inc.id}
                      onClick={() => void updateStatus(inc.id, "ACKNOWLEDGED")}
                    >
                      <ShieldAlert className="w-3.5 h-3.5" /> Acknowledge
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="success"
                    loading={busyId === inc.id}
                    onClick={() => void updateStatus(inc.id, "RESOLVED")}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Resolve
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


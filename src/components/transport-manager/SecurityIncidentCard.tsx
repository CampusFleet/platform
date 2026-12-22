"use client";

import React from "react";
import Link from "next/link";
import { BusFront, CheckCircle2, Clock, ExternalLink, MapPin, Send, ShieldAlert } from "lucide-react";
import type { BusSecurityIncident } from "@/lib/types";
import { Badge, Button, Card, cn } from "@/components/ui";

export const SEVERITY_LABEL: Record<string, string> = { CRITICAL: "Critical", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };
export const STATUS_LABEL: Record<string, string> = { ACTIVE: "Open", ACKNOWLEDGED: "Acknowledged", RESOLVED: "Resolved" };
export const incidentTypeLabel = (v: string) => {
  const t = v.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** One security incident: severity, bus, stop, evidence photos and the manager's actions. */
export function SecurityIncidentCard({
  incident,
  onAlertDriver,
  onAcknowledge,
  onResolve,
}: {
  incident: BusSecurityIncident;
  onAlertDriver: () => void;
  onAcknowledge: () => void;
  onResolve: () => void;
}) {
  const isCritical = incident.severity === "CRITICAL";
  const isActive = incident.status === "ACTIVE";
  const sightings = incident.sightings || [];
  const hasEvidence = incident.hasEvidence || sightings.some((x) => x.hasEvidence);

  return (
    <Card data-tour="tm-security-incident" className={cn(isActive && isCritical && "border-danger/60")}>
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div
            aria-hidden
            className={cn(
              "hidden sm:flex w-11 h-11 rounded-xl shrink-0 items-center justify-center",
              isCritical ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning"
            )}
          >
            <ShieldAlert className="w-5 h-5" />
          </div>

          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Badge tone={isCritical ? "red" : "amber"}>{SEVERITY_LABEL[incident.severity] ?? incident.severity}</Badge>
              <Badge>{incidentTypeLabel(incident.incidentType)}</Badge>
              {incident.metadata?.source === "BUS_FACE_SCAN" && (
                <Badge tone="blue">
                  Face camera scan{incident.metadata?.channel ? ` · ${String(incident.metadata.channel)}` : ""}
                </Badge>
              )}
              {incident.metadata?.source === "PASSIVE_BUS_SCAN" && (
                <Badge tone="blue">
                  Auto low-speed scan{incident.metadata?.channel ? ` · ${String(incident.metadata.channel)}` : ""}
                  {incident.metadata?.speed_kmh != null ? ` · ${Math.round(Number(incident.metadata.speed_kmh))} km/h` : ""}
                </Badge>
              )}
              <Badge
                tone={incident.status === "ACTIVE" ? "red" : incident.status === "ACKNOWLEDGED" ? "amber" : "green"}
                dot
              >
                {STATUS_LABEL[incident.status] ?? incident.status}
              </Badge>
            </div>

            <div className="flex items-center gap-x-3 gap-y-1 text-sm pt-0.5 flex-wrap min-w-0">
              <Link
                href={`/transport-manager/buses/${incident.busId}?tab=alerts`}
                className="inline-flex items-center gap-1.5 min-h-11 sm:min-h-0 font-semibold text-primary hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <BusFront aria-hidden className="w-4 h-4" />
                <span>Bus {incident.busNumber || incident.busId}</span>
              </Link>
              {incident.busRegistrationNo && (
                <span className="text-xs text-muted-foreground">({incident.busRegistrationNo})</span>
              )}
              <span className="text-muted-foreground inline-flex items-center gap-1 min-w-0">
                <MapPin aria-hidden className="w-4 h-4 shrink-0" />
                <span className="truncate">{incident.stopName || "Stop not known"}</span>
              </span>
            </div>

            {(incident.sightingCount ?? 1) > 1 && (
              <Badge tone="amber">
                Same person seen {incident.sightingCount} times
                {incident.lastSeenAt &&
                  ` · last at ${new Date(incident.lastSeenAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`}
              </Badge>
            )}

            {hasEvidence && (
              <details className="pt-1">
                <summary className="inline-flex items-center min-h-11 text-sm font-medium text-primary cursor-pointer select-none rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  View face-camera photo{sightings.length > 1 ? "s" : ""} (access is logged)
                </summary>
                <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                  {(sightings.length
                    ? sightings
                    : [{ id: "", door: null as string | null, capturedAt: incident.createdAt, hasEvidence: Boolean(incident.hasEvidence) }])
                    .filter((x) => x.hasEvidence)
                    .slice(0, 8)
                    .map((x) => (
                      <figure key={x.id || "main"} className="shrink-0">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/biometrics/evidence/${incident.id}${x.id ? `?sighting=${x.id}` : ""}`}
                          alt="Face camera evidence"
                          loading="lazy"
                          className="w-32 h-32 object-cover rounded-xl border border-border bg-subtle"
                        />
                        <figcaption className="text-xs text-muted-foreground mt-1">
                          {new Date(x.capturedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                          {x.door ? ` · ${x.door === "CABIN" ? "cabin camera" : x.door === "IN" ? "boarding" : "leaving"}` : ""}
                        </figcaption>
                      </figure>
                    ))}
                </div>
              </details>
            )}

            <div className="flex items-center gap-x-3 gap-y-1 text-xs text-muted-foreground flex-wrap">
              <span className="font-mono">
                GPS: {incident.latitude.toFixed(4)}, {incident.longitude.toFixed(4)}
              </span>
              <a
                href={`https://www.google.com/maps?q=${incident.latitude},${incident.longitude}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline inline-flex items-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                View map <ExternalLink aria-hidden className="w-3 h-3" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
              <span className="inline-flex items-center gap-1">
                <Clock aria-hidden className="w-3 h-3" />
                {new Date(incident.createdAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })}{" "}
                ({new Date(incident.createdAt).toLocaleDateString()})
              </span>
            </div>

            {incident.resolutionNotes && (
              <p className="mt-2 text-sm bg-subtle p-3 rounded-xl text-muted-foreground">
                <span className="font-semibold text-foreground">Resolution notes:</span> {incident.resolutionNotes}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end border-t md:border-t-0 pt-3 md:pt-0 border-border">
          <Button variant="secondary" onClick={onAlertDriver} title="Send a warning to the driver's console">
            <Send aria-hidden className="w-4 h-4" /> Alert driver
          </Button>
          {incident.status === "ACTIVE" && (
            <Button data-tour="tm-security-acknowledge" variant="secondary" onClick={onAcknowledge}>
              <Clock aria-hidden className="w-4 h-4" /> Acknowledge
            </Button>
          )}
          {incident.status !== "RESOLVED" && (
            <Button data-tour="tm-security-resolve" variant="success" onClick={onResolve}>
              <CheckCircle2 aria-hidden className="w-4 h-4" /> Resolve
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}

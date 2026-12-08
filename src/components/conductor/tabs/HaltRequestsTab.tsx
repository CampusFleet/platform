"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, Hand, MapPin, Phone, X } from "lucide-react";
import { useConductorContext } from "../ConductorContext";
import { Badge, Button, Card, EmptyState, PageHeader } from "@/components/ui";
import { linkButton } from "../crewStyles";
import { calculateDistanceKm } from "@/lib/utils";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { useAutoTour } from "@/components/tour/TourProvider";
import { CONDUCTOR_WAIT_REQUESTS_TOUR_ID, conductorWaitRequestsTourSteps } from "@/lib/tours/conductor";

/**
 * "Wait for me" requests from riders on the conductor's current run. Data comes with the duty poll
 * (/api/crew/duty every 8 s: haltRequests + busLocation), so this tab adds no polling of its own.
 * Approve/Reject → PATCH /api/dispatch/halt-requests (crew must be assigned to the trip).
 */

const HOLD_SECONDS = 120;

function chime() {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(587, ctx.currentTime);
    o.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.2);
    g.gain.setValueAtTime(0.3, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
    o.connect(g);
    g.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.4);
  } catch {
    /* no audio */
  }
}

export default function HaltRequestsTab() {
  const { duty, activeTrip, showToast, refreshLiveState } = useConductorContext();
  const requests = duty?.haltRequests || [];
  const bus = duty?.busLocation || null;
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const pendingCount = requests.filter((r) => r.status === "PENDING").length;
  const prevPending = useRef(pendingCount);
  useAutoTour(CONDUCTOR_WAIT_REQUESTS_TOUR_ID, conductorWaitRequestsTourSteps, Boolean(activeTrip));

  useEffect(() => {
    if (pendingCount > prevPending.current) chime();
    prevPending.current = pendingCount;
  }, [pendingCount]);

  useEffect(() => {
    if (!requests.some((r) => r.status === "APPROVED")) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [requests]);

  const act = async (studentId: string, status: "APPROVED" | "REJECTED" | "COMPLETED") => {
    if (!activeTrip) return;
    setBusy(studentId);
    try {
      const res = await fetch("/api/dispatch/halt-requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tripId: activeTrip.id, studentId, status }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not update the request.");
      showToast(status === "APPROVED" ? "The student was told the bus will wait." : status === "REJECTED" ? "The student was told the bus cannot wait." : "Request closed.");
      await refreshLiveState();
    } catch (e) {
      showToast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };

  if (!activeTrip) {
    return (
      <EmptyState className="mt-10" icon={<Hand className="w-6 h-6" />} title="No trip right now">
        Wait requests appear here once you have a trip for today.
      </EmptyState>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Wait requests"
        description="Students who asked the bus to wait for them"
        actions={<span data-tour="conductor-halt-count">{pendingCount > 0 ? <Badge tone="amber" dot>{pendingCount} waiting</Badge> : <Badge tone="green">None waiting</Badge>}</span>}
      />
      {requests.length === 0 ? (
        <Card data-tour="conductor-halt-list">
          <EmptyState icon={<Hand className="w-6 h-6" />} title="No requests on this run">
            You will hear a chime when a student asks the bus to wait.
          </EmptyState>
        </Card>
      ) : (
        <ul className="space-y-2" data-tour="conductor-halt-list">
          {requests.map((r) => {
            const phone = duty?.manifest.find((p) => p.studentId === r.studentId)?.phone || null;
            const km = bus && Number.isFinite(r.latitude) ? calculateDistanceKm(bus.latitude, bus.longitude, r.latitude, r.longitude) : null;
            const left = r.status === "APPROVED" ? Math.max(0, HOLD_SECONDS - Math.round((now - new Date(r.updatedAt).getTime()) / 1000)) : null;
            const tone = r.status === "PENDING" ? "amber" : r.status === "APPROVED" ? "green" : r.status === "REJECTED" ? "red" : "neutral";
            return (
              <li key={r.studentId} className="p-3 rounded-2xl bg-card border border-border shadow-sm space-y-3 min-w-0">
                <div className="flex items-start gap-3 min-w-0">
                  {r.studentPhoto ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={getSafePhotoUrl(r.studentPhoto)} alt="" className="w-12 h-12 rounded-xl object-cover shrink-0" />
                  ) : (
                    <div aria-hidden className="w-12 h-12 rounded-xl bg-subtle shrink-0" />
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <p className="text-base font-semibold truncate">{r.studentName}</p>
                      <Badge tone={tone} className="shrink-0">{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="tabular-nums">Asked {new Date(r.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>
                      {km != null && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin aria-hidden className="w-4 h-4" /> {km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`} from the bus
                        </span>
                      )}
                    </p>
                    {left != null && (
                      <p className="text-sm font-semibold text-success tabular-nums">
                        Holding · {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} left
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {r.status === "PENDING" && (
                    <>
                      <Button variant="success" className="flex-1" loading={busy === r.studentId} data-tour="conductor-halt-wait" onClick={() => act(r.studentId, "APPROVED")}>
                        <Check aria-hidden className="w-4 h-4" /> Wait
                      </Button>
                      <Button variant="secondary" className="flex-1" disabled={busy === r.studentId} data-tour="conductor-halt-reject" onClick={() => act(r.studentId, "REJECTED")}>
                        <X aria-hidden className="w-4 h-4" /> Can&apos;t wait
                      </Button>
                    </>
                  )}
                  {r.status === "APPROVED" && (
                    <Button variant="secondary" className="flex-1" loading={busy === r.studentId} data-tour="conductor-halt-done" onClick={() => act(r.studentId, "COMPLETED")}>
                      Done
                    </Button>
                  )}
                  {Number.isFinite(r.latitude) && (
                    <a className={linkButton({ variant: "secondary" })} href={`https://www.google.com/maps?q=${r.latitude},${r.longitude}`} target="_blank" rel="noreferrer">
                      <MapPin aria-hidden className="w-4 h-4" /> Map
                    </a>
                  )}
                  {phone && (
                    <a className={linkButton({ variant: "secondary" })} href={`tel:${phone}`} aria-label={`Call ${r.studentName}`}>
                      <Phone aria-hidden className="w-4 h-4 text-success" /> Call
                    </a>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

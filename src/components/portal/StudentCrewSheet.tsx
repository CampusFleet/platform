"use client";

import React, { useEffect, useState } from "react";
import { Phone, ShieldAlert } from "lucide-react";
import type { PublicRide } from "@/lib/students/ride";
import { Alert, Sheet, Skeleton } from "@/components/ui";

/**
 * "Contact crew" sheet for students: today's bus and the conductor actually assigned to it
 * (from /api/students/ride). No guessed bus, no first-conductor fallback, no made-up numbers.
 */
export function StudentCrewSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [ride, setRide] = useState<PublicRide | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(false);
    fetch("/api/students/ride", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => (d.success ? setRide(d.ride) : setError(true)))
      .catch(() => setError(true));
  }, [open]);

  const stop = ride?.stops.find((s) => s.id === ride.myStopId);

  return (
    <Sheet open={open} onClose={onClose} title="Contact your bus">
      {!ride && !error && (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-24" />
          <Skeleton className="h-12" />
        </div>
      )}
      {error && <Alert tone="danger">Could not load your bus. Try again in a moment.</Alert>}
      {ride && !ride.hasRide && <p className="text-sm text-muted-foreground">You have no bus today, so there is no crew to contact.</p>}
      {ride?.hasRide && (
        <div className="space-y-3">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Bus</dt>
            <dd className="font-semibold text-foreground text-right">{ride.busNumber ? `Bus ${ride.busNumber}` : "Not set"}</dd>
            <dt className="text-muted-foreground">Shift</dt>
            <dd className="font-semibold text-foreground text-right truncate">{ride.shiftName || "Not set"}</dd>
            <dt className="text-muted-foreground">Route</dt>
            <dd className="font-semibold text-foreground text-right truncate">{ride.routeName || "Not set"}</dd>
            <dt className="text-muted-foreground">Your stop</dt>
            <dd className="font-semibold text-foreground text-right truncate">{stop?.name || "Not set"}</dd>
          </dl>
          {ride.conductor?.phone ? (
            <a
              href={`tel:${ride.conductor.phone}`}
              className="flex items-center justify-center gap-2 h-14 px-5 rounded-2xl bg-success text-white dark:text-black font-semibold text-base min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Phone aria-hidden className="w-5 h-5 shrink-0" />
              <span className="truncate">Call conductor{ride.conductor.name ? ` · ${ride.conductor.name}` : ""}</span>
            </a>
          ) : (
            <p className="text-sm text-muted-foreground">No conductor is assigned to your bus yet.</p>
          )}
        </div>
      )}
      <a
        href="tel:112"
        className="mt-4 flex items-center gap-3 h-11 px-4 rounded-xl border border-danger/40 text-danger font-semibold text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ShieldAlert aria-hidden className="w-5 h-5 shrink-0" /> Emergency: call 112
      </a>
    </Sheet>
  );
}

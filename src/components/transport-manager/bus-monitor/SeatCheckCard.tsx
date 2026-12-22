"use client";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Armchair } from "lucide-react";
import { Alert, Badge, Card, CardHeader } from "@/components/ui";
import { healthAgeText } from "./channel-health";
interface Check {
  checked_at: string;
  channel: string;
  camera_moved: boolean;
  people: number | null;
  not_on_seat: number | null;
  occupied: string[];
  unmarked: string[];
  hidden: string[];
  far: string[];
  object_seats?: string[];
}
/** Latest camera seat check of the bus (every 2 min during a trip; src/lib/mdvr/seat-check.ts). */
export function SeatCheckCard({ busId }: { busId: number }) {
  const [check, setCheck] = useState<Check | null | undefined>(undefined);
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const d = await (await fetch(`/api/transport-manager/buses/${busId}/seat-check`, { cache: "no-store" })).json();
        if (!stop && d.success) setCheck(d.check ?? null);
      } catch {
        /* keep the last one */
      }
    };
    void load();
    const t = window.setInterval(() => !document.hidden && void load(), 60_000);
    return () => {
      stop = true;
      window.clearInterval(t);
    };
  }, [busId]);
  if (check === undefined) return null;
  const cannotSee = check ? check.hidden.length + check.far.length : 0;
  return (
    <Card>
      <CardHeader
        icon={<Armchair className="w-5 h-5" />}
        title={check ? `Seat check · ${check.channel}` : "Seat check"}
        subtitle={check ? healthAgeText(check.checked_at) : "No seat check yet"}
      />
      {!check && <p className="text-sm text-muted-foreground">Turn on “Seat check” for a camera and mark its seats in Transport admin → Bus Fleet → Cameras. It runs every 2 minutes during trips.</p>}
      {check?.camera_moved && (
        <Alert tone="warning" title="Camera has moved">
          The picture no longer matches the seats, so the check is paused. Point the camera back, or mark the seats again.
        </Alert>
      )}
      {check && !check.camera_moved && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="blue">{check.occupied.length} seats taken</Badge>
            <Badge tone={check.unmarked.length ? "red" : "green"}>{check.unmarked.length ? `${check.unmarked.length} without attendance` : "All taken seats have attendance"}</Badge>
            {(check.object_seats?.length ?? 0) > 0 && (
              <Badge tone="amber">{check.object_seats!.length} non-human / bag</Badge>
            )}
            {cannotSee > 0 && <Badge>{cannotSee} seats the camera cannot see</Badge>}
            {check.not_on_seat ? <Badge tone="amber">{check.not_on_seat} standing</Badge> : null}
          </div>
          {check.unmarked.length > 0 && (
            <p className="text-sm text-foreground">
              Seats without attendance: <span className="font-semibold tabular-nums">{check.unmarked.join(", ")}</span>
            </p>
          )}
          {(check.object_seats?.length ?? 0) > 0 && (
            <p className="text-sm text-foreground">
              Non-human / bag detected: <span className="font-semibold tabular-nums">{check.object_seats!.join(", ")}</span>
            </p>
          )}
          <Link
            href="/transport-manager/security?tab=seats"
            className="inline-flex items-center text-xs font-medium text-primary hover:underline"
          >
            Review proofs and resolve in Security →
          </Link>
        </div>
      )}
    </Card>
  );
}

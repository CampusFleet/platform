"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { Stat } from "@/components/ui";

interface Occupancy {
  onboard: number;
  roaming: number;
  alighted: number;
  unregisteredOnboard: number;
  updatedAt: string;
}

/** Live passenger count from door cameras (refreshes on every gate event via SSE). */
export function GateOccupancyCard({ busId, capacity }: { busId: number; capacity?: number }) {
  const [occ, setOcc] = useState<Occupancy | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/gate/occupancy?busId=${busId}`, { cache: "no-store" });
    if (res.ok) setOcc(await res.json());
  }, [busId]);

  useEffect(() => {
    load();
    let source: EventSource | null = null;
    if (typeof window !== "undefined" && "EventSource" in window) {
      source = new EventSource(`/api/ops/stream?busId=${busId}`);
      source.addEventListener("GATE", () => load());
    }
    const t = setInterval(load, 60000);
    return () => {
      clearInterval(t);
      source?.close();
    };
  }, [busId, load]);

  if (!occ) return null;
  return (
    <div className="grid grid-cols-3 gap-2" aria-label="Door camera counts">
      <Stat label="On board (cameras)" value={occ.onboard} hint={capacity ? `of ${capacity} seats` : undefined} />
      <Stat label="Stepped out" value={occ.roaming} />
      <Stat
        label="Unregistered"
        value={
          <span className={occ.unregisteredOnboard > 0 ? "text-danger inline-flex items-center gap-1" : undefined}>
            {occ.unregisteredOnboard > 0 && <ShieldAlert aria-hidden className="w-5 h-5" />}
            {occ.unregisteredOnboard}
          </span>
        }
      />
    </div>
  );
}

"use client";

import React, { useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { BusFront, Route as RouteIcon, X } from "lucide-react";
import type { Route, Stop } from "@/lib/types";
import type { CommuterCorridorMapHandle } from "@/components/maps/CommuterCorridorMap";
import type { CrewDuty } from "@/lib/crew/duty";
import { MapBoundary } from "@/components/maps/MapBoundary";
import { Badge, IconButton, Skeleton, cn } from "@/components/ui";

const CommuterCorridorMap = dynamic(() => import("@/components/maps/CommuterCorridorMap"), {
  ssr: false,
  loading: () => <Skeleton className="w-full h-full rounded-none" />,
});

/**
 * Conductor live map: the current run's route, the bus (from the duty poll's busLocation) and, per
 * stop, how many riders are still to board there. Read-only; the driver moves the trip along.
 */
export function CrewLiveMap({ duty, onClose }: { duty: CrewDuty; onClose: () => void }) {
  const trip = duty.trip!;
  const mapRef = useRef<CommuterCorridorMapHandle>(null);
  const stops = useMemo(() => [...(trip.route?.stops || [])].sort((a, b) => a.order - b.order), [trip.route]);

  const mapStops = useMemo(() => stops.map((s) => ({ id: s.stopId, name: s.name, latitude: s.latitude, longitude: s.longitude } as unknown as Stop)), [stops]);
  const mapRoute = useMemo(
    () =>
      trip.route
        ? ({ id: trip.route.id, name: trip.route.name, color: "#2563EB", stops: mapStops.map((s, i) => ({ stopId: s.id, stopOrder: stops[i].order, stop: s })) } as unknown as Route)
        : null,
    [trip.route, mapStops, stops]
  );

  const counts = useMemo(() => {
    const m = new Map<string, { waiting: number; onBoard: number }>();
    for (const p of duty.manifest) {
      const c = m.get(p.boardingStopId) || { waiting: 0, onBoard: 0 };
      if (p.status === "BOARDED") c.onBoard++;
      else if (p.status === "ASSIGNED" || p.status === "SEAT_SELECTED") c.waiting++;
      m.set(p.boardingStopId, c);
    }
    return m;
  }, [duty.manifest]);

  const bus = duty.busLocation;
  const idx = trip.currentStopIndex ?? 0;
  const running = trip.status === "IN_PROGRESS";

  return (
    <div className="h-[100dvh] flex flex-col bg-background text-foreground">
      <div className="flex items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 border-b border-border bg-card">
        <IconButton label="Close map" icon={<X className="w-5 h-5" />} onClick={onClose} className="-ml-1" />
        <h2 className="flex-1 min-w-0 text-base font-semibold truncate">
          Bus {trip.bus.busNumber}
          {trip.shift ? ` · ${trip.shift.name}` : ""}
        </h2>
        {bus ? <Badge tone="green" dot>GPS live</Badge> : <Badge tone="amber">No GPS</Badge>}
      </div>

      <div className="relative flex-1 min-h-[200px]">
        <MapBoundary where="crew-map">
          <CommuterCorridorMap
            ref={mapRef}
            assignedRoute={mapRoute}
            allStops={mapStops}
            busLocation={bus ? { busId: trip.bus.id, latitude: bus.latitude, longitude: bus.longitude } : null}
            busName={`Bus ${trip.bus.busNumber}`}
            isTelematicsLive={Boolean(bus)}
            height="100%"
            className="absolute inset-0"
            hideInlineControls
            focusBusOnLoad
          />
        </MapBoundary>
        <div className="absolute right-3 bottom-3 flex flex-col gap-2 z-[500]">
          <IconButton label="Show bus" variant="secondary" disabled={!bus} onClick={() => mapRef.current?.recenterOnBus()} icon={<BusFront className="w-5 h-5" />} className="rounded-full shadow-sm" />
          <IconButton label="Whole route" variant="secondary" onClick={() => mapRef.current?.fitCorridorBounds()} icon={<RouteIcon className="w-5 h-5" />} className="rounded-full shadow-sm" />
        </div>
      </div>

      <ol className="max-h-[42dvh] overflow-y-auto bg-card border-t border-border px-4 py-2 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] space-y-1">
        {stops.map((s, i) => {
          const c = counts.get(s.stopId) || { waiting: 0, onBoard: 0 };
          const passed = running && i < idx;
          const next = running && i === idx;
          return (
            <li key={s.stopId}>
              <button
                type="button"
                onClick={() => mapRef.current?.recenterOnStop(mapStops[i])}
                className="w-full min-h-11 flex items-center gap-3 py-1.5 px-1 rounded-xl text-left min-w-0 hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden
                  className={cn("w-3 h-3 rounded-full border-2 shrink-0", passed ? "bg-muted-foreground/40 border-transparent" : next ? "bg-success border-success" : "border-muted-foreground")}
                />
                <span className={cn("flex-1 min-w-0 truncate text-sm", passed && "text-muted-foreground", next && "font-semibold")}>
                  {s.name}
                  {passed && <span className="sr-only"> (passed)</span>}
                </span>
                {next && <Badge tone="green">Next</Badge>}
                {c.waiting > 0 && <Badge tone="amber">{c.waiting} to board</Badge>}
                {c.onBoard > 0 && <Badge tone="green">{c.onBoard} on</Badge>}
              </button>
            </li>
          );
        })}
        {stops.length === 0 && <li className="py-2 text-sm text-muted-foreground">This route has no stops set.</li>}
      </ol>
    </div>
  );
}

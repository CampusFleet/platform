"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowLeft, Bus as BusIcon, Hand, LocateFixed, MapPin, Phone, Route as RouteIcon } from "lucide-react";
import type { Route, Stop } from "@/lib/types";
import type { CommuterCorridorMapHandle } from "@/components/maps/CommuterCorridorMap";
import type { PublicRide, RideLive } from "@/lib/students/ride";
import { resolveRideStatus } from "@/lib/students/ride-times";
import { rideLiveDelayMs } from "@/lib/client/polling";
import { Alert, Badge, Button, EmptyState, IconButton, Skeleton, cn } from "@/components/ui";
import { calculateHaversineDistanceKm } from "@/lib/eta-calculator";
import { MapBoundary } from "@/components/maps/MapBoundary";
import { useAutoTour } from "@/components/tour/TourProvider";
import { STUDENT_RADAR_TOUR_ID, studentRadarTourSteps } from "@/lib/tours/student";

const CommuterCorridorMap = dynamic(() => import("@/components/maps/CommuterCorridorMap"), {
  ssr: false,
  loading: () => <Skeleton className="w-full h-full rounded-none" />,
});

/**
 * Student live radar. Shows only the student's own ride (from /api/students/ride, rendered by the
 * server page) and refreshes one small status call (/api/students/ride/live) adaptively while visible:
 * 12–15 s when live/in progress, 25–30 s when scheduled, 5 min when ended/cancelled/no ride.
 * No trip ids, no other buses or staff.
 */

const RESUME_COOLDOWN_MS = 4_000;
const STALE_SECONDS = 180;
const FALLBACK_KMH = 22; // used for "about N min" when the bus is moving slowly or stopped

/** "07:45" or "07:45:00" → "7:45 AM". Display only. */
function to12h(t: string | null | undefined) {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return t;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function statusBadge(live: RideLive | null, ride: PublicRide, nowMs: number | null) {
  if (!live) return <Badge>Loading</Badge>;
  const status = nowMs != null ? resolveRideStatus(live.status, ride, null, nowMs) : live.status;
  if (status === "COMPLETED") return <Badge>Trip ended</Badge>;
  if (status === "CANCELLED") return <Badge tone="red">Cancelled</Badge>;
  if (live.bus && live.bus.ageSeconds <= STALE_SECONDS) return <Badge tone="green" dot>Live</Badge>;
  if (status === "IN_PROGRESS") return <Badge tone="amber" dot>Bus GPS offline</Badge>;
  return <Badge tone="blue">Not started</Badge>;
}

export default function FullScreenLiveRadarView({ initialRide }: { initialRide: PublicRide }) {
  const ride = initialRide;
  const mapRef = useRef<CommuterCorridorMapHandle>(null);
  const [live, setLive] = useState<RideLive | null>(null);
  const [haltBusy, setHaltBusy] = useState(false);
  const [haltError, setHaltError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const lastFetchRef = useRef(0);
  const liveRef = useRef<RideLive | null>(null);
  const rideRef = useRef(ride);
  rideRef.current = ride;
  useEffect(() => {
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);
  useAutoTour(STUDENT_RADAR_TOUR_ID, studentRadarTourSteps, ride.hasRide && live !== null);

  // Adaptive status call: 12–15 s when live, 25–30 s when scheduled, 5 min when ended/cancelled/no ride.
  useEffect(() => {
    if (!ride.hasRide) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let alive = true;
    const schedule = () => {
      if (!alive) return;
      if (timer) clearTimeout(timer);
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const cur = liveRef.current;
      const eff = cur ? { status: resolveRideStatus(cur.status, rideRef.current, null, Date.now()), bus: cur.bus } : null;
      timer = setTimeout(tick, rideLiveDelayMs(eff, "radar"));
    };
    const tick = async () => {
      if (document.visibilityState === "visible" && (typeof navigator === "undefined" || navigator.onLine !== false)) {
        lastFetchRef.current = Date.now();
        try {
          const r = await fetch("/api/students/ride/live", { cache: "no-store" });
          const d = await r.json();
          if (alive && d.success) {
            liveRef.current = d.live;
            setLive(d.live);
          }
        } catch {
          /* keep last value */
        }
      }
      schedule();
    };
    void tick();
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastFetchRef.current >= RESUME_COOLDOWN_MS) {
        if (timer) clearTimeout(timer);
        void tick();
      }
    };
    const onOnline = () => {
      if (timer) clearTimeout(timer);
      void tick();
    };
    const onOffline = () => {
      if (timer) clearTimeout(timer);
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [ride.hasRide]);

  const stops = useMemo(() => [...ride.stops].sort((a, b) => a.order - b.order), [ride.stops]);
  const myStop = stops.find((s) => s.id === ride.myStopId) || null;

  // Shapes the map component expects.
  const mapStops = useMemo(
    () => stops.map((s) => ({ id: s.id, name: s.name, latitude: s.latitude, longitude: s.longitude } as unknown as Stop)),
    [stops]
  );
  const mapRoute = useMemo(
    () =>
      ride.hasRide
        ? ({
            id: `ride-${ride.busId ?? "x"}`,
            name: ride.routeName || "Route",
            color: ride.routeColor || "#10B981",
            stops: mapStops.map((s, i) => ({ stopId: s.id, stopOrder: stops[i].order, stop: s })),
          } as unknown as Route)
        : null,
    [ride.hasRide, ride.busId, ride.routeName, ride.routeColor, mapStops, stops]
  );
  const mapMyStop = mapStops.find((s) => s.id === ride.myStopId) || null;

  const busLive = live?.bus && live.bus.ageSeconds <= STALE_SECONDS ? live.bus : null;
  const passedIndex = live?.currentStopIndex ?? -1;
  const myIndex = myStop ? stops.indexOf(myStop) : -1;

  const eta = useMemo(() => {
    if (!busLive || !myStop || live?.boarded || (myIndex >= 0 && passedIndex > myIndex)) return null;
    const km = calculateHaversineDistanceKm(busLive.latitude, busLive.longitude, myStop.latitude, myStop.longitude);
    const kmh = busLive.speedKmh > 8 ? busLive.speedKmh : FALLBACK_KMH;
    return { km, mins: Math.max(1, Math.round((km / kmh) * 60)) };
  }, [busLive, myStop, live?.boarded, myIndex, passedIndex]);

  const canAskToWait =
    ride.hasRide && live && !live.boarded && ["SCHEDULED", "IN_PROGRESS", "DELAYED"].includes(live.status) && (!live.halt || live.halt.status === "REJECTED");

  const askToWait = useCallback(() => {
    setHaltError(null);
    if (!navigator.geolocation) {
      setHaltError("Location is needed so the crew can see where you are.");
      return;
    }
    setHaltBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const r = await fetch("/api/students/ride/halt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok || !d.success) throw new Error(d.error || "Could not send the request.");
          setLive((l) => (l ? { ...l, halt: d.halt } : l));
        } catch (e) {
          setHaltError((e as Error).message);
        } finally {
          setHaltBusy(false);
        }
      },
      () => {
        setHaltBusy(false);
        setHaltError("Allow location access so the crew can see where you are.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }, []);

  if (!ride.hasRide) {
    return (
      <div className="min-h-[100dvh] flex flex-col bg-background">
        <TopBar title="Live bus" badge={null} />
        <div className="flex-1 flex items-center justify-center p-4">
          <EmptyState
            icon={<BusIcon className="w-6 h-6" />}
            title="No bus for you today"
            action={
              <Link
                href="/portal"
                className="inline-flex items-center justify-center h-11 px-4 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                Go to My Commute
              </Link>
            }
          >
            Your bus appears here once you have a seat on today&apos;s boarding chart.
          </EmptyState>
        </div>
      </div>
    );
  }

  const haltText =
    live?.halt?.status === "PENDING" ? "Waiting for the crew to reply…" : live?.halt?.status === "APPROVED" ? "The crew will wait for you. Please hurry." : live?.halt?.status === "COMPLETED" ? "Wait request closed." : null;
  const departs = to12h(ride.departureTime);

  return (
    <div className="h-[100dvh] flex flex-col bg-background overflow-hidden">
      <TopBar title={ride.busNumber ? `Bus ${ride.busNumber}` : "Your bus"} badge={<span data-tour="student-radar-status" className="shrink-0">{statusBadge(live, ride, nowMs)}</span>} />

      <div className="relative flex-1 min-h-[220px]">
        <MapBoundary where="radar">
          <CommuterCorridorMap
            ref={mapRef}
            homeCoords={ride.home}
            assignedStop={mapMyStop}
            assignedRoute={mapRoute}
            allStops={mapStops}
            busLocation={busLive ? { busId: ride.busId, ...busLive } : null}
            busName={ride.busNumber ? `Bus ${ride.busNumber}` : "Bus"}
            isTelematicsLive={Boolean(busLive)}
            height="100%"
            className="absolute inset-0"
            hideInlineControls
          />
        </MapBoundary>
        <div data-tour="student-radar-map-buttons" className="absolute right-3 bottom-6 flex flex-col gap-2 z-[500]">
          <MapButton label="Show bus" onClick={() => mapRef.current?.recenterOnBus()} disabled={!busLive} icon={<BusIcon className="w-5 h-5" />} />
          <MapButton label="Show my stop" onClick={() => mapRef.current?.recenterOnStop(mapMyStop)} disabled={!mapMyStop} icon={<MapPin className="w-5 h-5" />} />
          <MapButton label="Show me" onClick={() => mapRef.current?.recenterOnGps()} icon={<LocateFixed className="w-5 h-5" />} />
          <MapButton label="Whole route" onClick={() => mapRef.current?.fitCorridorBounds()} icon={<RouteIcon className="w-5 h-5" />} />
        </div>
      </div>

      <section
        aria-label="Trip details"
        className="max-h-[48dvh] overflow-y-auto bg-card border-t border-border rounded-t-2xl -mt-4 relative z-[600] pb-[calc(env(safe-area-inset-bottom)+0.75rem)]"
      >
        <div className="w-10 h-1 rounded-full bg-border mx-auto mt-2" aria-hidden />
        <div className="px-4 pt-3 space-y-3">
          <div data-tour="student-radar-summary" className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-base font-semibold text-foreground truncate">
                {ride.shiftName || "Today's ride"}
                {departs ? ` · ${departs}` : ""}
              </p>
              <p className="text-sm text-muted-foreground truncate">{ride.routeName || "Route not set"}</p>
            </div>
            <div className="text-right shrink-0" aria-live="polite">
              {live?.boarded ? (
                <Badge tone="green">On board</Badge>
              ) : eta ? (
                <>
                  <p className="text-2xl font-bold tabular-nums text-foreground leading-none">~{eta.mins} min</p>
                  <p className="text-xs text-muted-foreground">to your stop</p>
                </>
              ) : null}
              {live && live.delayMinutes > 0 && <p className="text-xs font-medium text-warning">{live.delayMinutes} min late</p>}
            </div>
          </div>

          {myStop && !live?.boarded && (
            <p className="text-sm text-muted-foreground">
              Your stop: <strong className="font-semibold text-foreground">{myStop.name}</strong>
              {myStop.plannedTime ? ` · planned ${to12h(myStop.plannedTime)}` : ""}
            </p>
          )}

          {(canAskToWait || ride.conductor?.phone) && (
            <div className="flex flex-wrap gap-2">
              {canAskToWait && (
                <Button data-tour="student-radar-wait" variant="secondary" onClick={askToWait} loading={haltBusy}>
                  <Hand aria-hidden className="w-4 h-4" /> Ask bus to wait
                </Button>
              )}
              {ride.conductor?.phone && (
                <a
                  href={`tel:${ride.conductor.phone}`}
                  className="inline-flex items-center gap-2 h-11 px-4 rounded-xl text-sm font-semibold bg-card border border-border text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Phone aria-hidden className="w-4 h-4 text-success" /> Call conductor
                </a>
              )}
            </div>
          )}
          {haltText && <Alert tone={live?.halt?.status === "APPROVED" ? "success" : "info"}>{haltText}</Alert>}
          {live?.halt?.status === "REJECTED" && <Alert tone="warning">The crew could not wait this time.</Alert>}
          {haltError && <Alert tone="danger">{haltError}</Alert>}

          <div data-tour="student-radar-stops" className="rounded-xl border border-border p-2">
            <h2 className="sr-only">Stops</h2>
            <ol>
              {stops.map((s, i) => {
                const passed = i <= passedIndex && live?.status === "IN_PROGRESS";
                const next = i === passedIndex + 1 && live?.status === "IN_PROGRESS";
                const mine = s.id === ride.myStopId;
                return (
                  <li key={s.id} className="min-w-0">
                    <button
                      type="button"
                      onClick={() => mapRef.current?.recenterOnStop(mapStops[i])}
                      className="w-full flex items-center gap-3 min-h-[44px] px-2 rounded-lg text-left hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-w-0"
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "w-3 h-3 rounded-full border-2 shrink-0",
                          passed ? "bg-border border-border" : next ? "bg-success border-success" : "border-muted-foreground",
                          mine && !passed && "border-primary bg-primary"
                        )}
                      />
                      <span className={cn("flex-1 min-w-0 text-sm truncate", passed ? "text-muted-foreground" : "text-foreground", mine && "font-semibold")}>
                        {s.name}
                        {mine ? " (your stop)" : ""}
                      </span>
                      {(passed || next) && <span className="shrink-0 text-xs font-medium text-muted-foreground">{passed ? "Passed" : "Next"}</span>}
                      {!passed && !next && s.skipped && <span className="shrink-0 text-xs font-medium text-muted-foreground">No stop</span>}
                      <span className="text-xs text-muted-foreground tabular-nums shrink-0">{to12h(s.plannedTime) || ""}</span>
                    </button>
                  </li>
                );
              })}
              {stops.length === 0 && <li className="p-2 text-sm text-muted-foreground">Stops for this route are not set yet.</li>}
            </ol>
          </div>
          <p className="text-xs text-muted-foreground">Times are planned times. Arrival estimates use straight-line distance and the bus&apos;s current speed.</p>
        </div>
      </section>
    </div>
  );
}

function TopBar({ title, badge }: { title: string; badge: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 bg-card/95 backdrop-blur border-b border-border z-[700]">
      <Link
        href="/portal"
        aria-label="Back to My Commute"
        className="w-11 h-11 -ml-1 shrink-0 rounded-xl inline-flex items-center justify-center text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft aria-hidden className="w-5 h-5" />
      </Link>
      <h1 className="flex-1 min-w-0 text-base font-semibold text-foreground truncate">{title}</h1>
      {badge}
    </div>
  );
}

function MapButton({ label, onClick, disabled, icon }: { label: string; onClick: () => void; disabled?: boolean; icon: React.ReactNode }) {
  return <IconButton label={label} icon={icon} onClick={onClick} disabled={disabled} variant="secondary" className="rounded-full shadow-sm" />;
}

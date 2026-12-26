"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, BusFront, CheckCircle2, Clock, MapPin, Navigation, Play, ReceiptText, ShieldAlert, Square, Wrench } from "lucide-react";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { MobileBottomNav } from "@/components/common/MobileBottomNav";
import { DriverGateCameraConsole } from "@/components/driver/DriverGateCameraConsole";
import { telematicsService } from "@/lib/telematicsService";
import { useAttendancePolicy } from "@/lib/attendance";
import { showDriverGateCamera } from "@/lib/driver/gate-camera";
import { useAutoTour } from "@/components/tour/TourProvider";
import { DRIVER_HOME_TOUR_ID, driverHomeTourSteps } from "@/lib/tours/driver";
import type { CrewDuty, DutyTrip } from "@/lib/crew/duty";
import { TodayRuns } from "@/components/conductor/TodayRuns";
import { Alert, Badge, Button, Card, EmptyState, Sheet, Stat, cn, useConfirm, useToast } from "@/components/ui";
import { linkButton } from "@/components/conductor/crewStyles";
import { DRIVER_NAV_ITEMS } from "./DriverShell";
import { AddFuelBillSheet } from "@/components/transport-admin/fuel/AddFuelBillSheet";
import { driverFuelBillBus } from "@/lib/fuel/access";

/**
 * Driver console. The trip (and so the bus) is whatever the transport manager assigned today;
 * the driver cannot pick a bus. Trip state goes through /api/crew/trip, GPS through
 * /api/telematics/live, incidents through /api/crew/sos, fuel bills (today's bus only) through /api/fuel/bills.
 */

const ARRIVE_METERS = 150;

function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const R = 6371000;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLng = ((b.longitude - a.longitude) * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.latitude * Math.PI) / 180) * Math.cos((b.latitude * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(x)));
}

type Fix = { latitude: number; longitude: number; speedKmh: number; headingDeg: number; accuracy: number };

export default function DriverConsole({ initialUser, initialDuty }: { initialUser: any; initialDuty: CrewDuty | null }) {
  const [duty, setDuty] = useState<CrewDuty | null>(initialDuty);
  const [selectedTripId, setSelectedTripId] = useState(initialDuty?.trip?.id || "");
  const [fix, setFix] = useState<Fix | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sosOpen, setSosOpen] = useState(false);
  const [fuelOpen, setFuelOpen] = useState(false);
  const { locks } = useAttendancePolicy();
  const trip: DutyTrip | null = duty?.trip || null;
  const stops = trip?.route?.stops || [];
  const idx = Math.min(trip?.currentStopIndex || 0, Math.max(0, stops.length - 1));
  useAutoTour(DRIVER_HOME_TOUR_ID, driverHomeTourSteps, Boolean(trip));
  const selectedRef = useRef(selectedTripId);
  const autoAdvancedRef = useRef<string | null>(null);
  const nextStop = stops[idx];
  const running = trip?.status === "IN_PROGRESS";
  // While the run is in progress this phone may be the bus's GPS: warn before the tab is closed or reloaded.
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);
  const onboardCount = duty?.manifest.filter((p) => p.status === "BOARDED").length ?? 0;
  const alightedCount = duty?.manifest.filter((p) => p.status === "ALIGHTED").length ?? 0;
  const pastStopAlerts = duty?.pastStopAlerts ?? [];

  const toast = useToast();
  const confirm = useConfirm();
  const say = (msg: string, tone: "success" | "error" | "info" = "success") => toast(msg, { tone });

  const refresh = useCallback(async () => {
    try {
      const q = selectedRef.current ? `?tripId=${encodeURIComponent(selectedRef.current)}` : "";
      const res = await fetch(`/api/crew/duty${q}`, { cache: "no-store" });
      const data = await res.json();
      if (res.ok && data.success) setDuty(data);
    } catch {}
  }, []);

  useEffect(() => {
    const tick = () => document.visibilityState === "visible" && refresh();
    const t = setInterval(tick, 15000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh]);

  const tripAction = useCallback(
    async (action: "START" | "SET_STOP" | "END", stopIndex?: number) => {
      if (!trip) return false;
      setBusy(true);
      try {
        const res = await fetch("/api/crew/trip", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tripId: trip.id, action, stopIndex }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          say(data.error || "Could not update the trip.", "error");
          return false;
        }
        await refresh();
        return true;
      } catch {
        say("Network error. Try again.", "error");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [trip, refresh]
  );

  // GPS: watch while the page is open; broadcast only while the trip is running.
  useEffect(() => {
    if (!navigator.geolocation) {
      setGpsError("This device has no GPS.");
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsError(null);
        setFix({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          speedKmh: pos.coords.speed != null && pos.coords.speed >= 0 ? Math.round(pos.coords.speed * 3.6) : 0,
          headingDeg: pos.coords.heading != null && !isNaN(pos.coords.heading) ? Math.round(pos.coords.heading) : 0,
          accuracy: Math.round(pos.coords.accuracy),
        });
      },
      (err) => setGpsError(err.code === err.PERMISSION_DENIED ? "Location permission is off. Allow it to share the bus position." : "Searching for GPS…"),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  useEffect(() => {
    if (!running || !fix || !trip) return;
    void telematicsService.broadcastLiveLocation({
      busId: trip.bus.id,
      busNumber: trip.bus.busNumber,
      tripId: trip.id,
      driverName: duty?.me.name,
      latitude: fix.latitude,
      longitude: fix.longitude,
      speedKmh: fix.speedKmh,
      headingDeg: fix.headingDeg,
      accuracy: fix.accuracy,
      currentStopId: stops[Math.max(0, idx - 1)]?.stopId,
      nextStopId: nextStop?.stopId,
      estimatedArrivalNextStopMins: 0,
      delayMinutes: 0,
      lastPingAt: new Date().toISOString(),
      source: "driver_gps",
    });
  }, [fix, running, trip, idx, nextStop?.stopId, stops, duty?.me.name]);

  // Arriving within 150 m of the next stop moves the trip on (once per stop).
  const distToNext = fix && nextStop ? distanceMeters(fix, nextStop) : null;
  useEffect(() => {
    if (!running || distToNext === null || distToNext > ARRIVE_METERS || !nextStop) return;
    if (autoAdvancedRef.current === nextStop.stopId || idx >= stops.length - 1) return;
    autoAdvancedRef.current = nextStop.stopId;
    say(`Arrived at ${nextStop.name}`, "info");
    void tripAction("SET_STOP", idx + 1);
  }, [distToNext, running, nextStop, idx, stops.length, tripAction]);

  const sendSos = async (type: "BREAKDOWN" | "TRAFFIC" | "MEDICAL") => {
    if (!trip) return;
    try {
      const res = await fetch("/api/crew/sos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tripId: trip.id, type, ...(fix ? { latitude: fix.latitude, longitude: fix.longitude } : {}) }),
      });
      const data = await res.json();
      say(res.ok && data.success ? "Reported to the transport office." : data.error || "Could not send the report.", res.ok && data.success ? "success" : "error");
    } catch {
      say("Network error. The report was not sent.", "error");
    }
    setSosOpen(false);
  };

  const navItems = DRIVER_NAV_ITEMS;

  const mapsHref = nextStop ? `https://www.google.com/maps/dir/?api=1&destination=${nextStop.latitude},${nextStop.longitude}&travelmode=driving` : null;

  const endTrip = async () => {
    const ok = await confirm({
      title: "End this trip?",
      message: "Bus location sharing stops and the trip is marked completed.",
      confirmLabel: "End trip",
      destructive: true,
    });
    if (ok && (await tripAction("END"))) say("Trip completed.");
  };

  const statusBadge = running ? (
    <Badge tone="green" dot>On route</Badge>
  ) : trip?.status === "COMPLETED" ? (
    <Badge tone="neutral">Done</Badge>
  ) : (
    <Badge tone="amber">Not started</Badge>
  );
  const canArrive = running && idx < stops.length - 1;
  // "Add fuel bill" only for the bus of today's trip shown (the server checks crewsBusToday again).
  const fuelBus = driverFuelBillBus(initialUser?.role, duty);

  return (
    <div className="min-h-[100dvh] w-full overflow-x-clip bg-background text-foreground pb-28">
      <UnifiedAppHeader role="driver" portalTitle="Driver" portalSubtitle={trip ? `Bus ${trip.bus.busNumber}${trip.shift ? ` • ${trip.shift.name}` : ""}` : "No trip assigned today"} />

      <main id="main" className="max-w-3xl mx-auto p-4 space-y-4 min-w-0">
        {!trip ? (
          <EmptyState className="mt-6" icon={<BusFront className="w-6 h-6" />} title="No trip assigned today">
            {duty?.me.staffId
              ? "The transport manager has not assigned you to a bus for today."
              : "Your login is not linked to a driver profile yet. Ask the transport office to link it."}
          </EmptyState>
        ) : (
          <>
            <TodayRuns trips={duty?.trips || []} currentId={trip.id} tour="driver-today-runs" />

            {/* Trip card: who, where, and the one main action */}
            <Card className="space-y-4">
              <div className="flex items-start gap-3 min-w-0" data-tour="driver-trip-info">
                <div aria-hidden className="w-16 h-16 shrink-0 rounded-2xl bg-primary text-primary-foreground flex flex-col items-center justify-center leading-none">
                  <span className="text-xs font-medium opacity-90">Bus</span>
                  <span className="text-2xl font-bold tabular-nums">{trip.bus.busNumber}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <h1 className="text-xl sm:text-2xl font-bold truncate">
                    <span className="sr-only">Bus {trip.bus.busNumber}, </span>
                    {trip.route?.name || "Route not set"}
                  </h1>
                  <p className="text-sm text-muted-foreground truncate">
                    {[trip.shift?.name, trip.shift?.startTime && `${trip.shift.startTime}–${trip.shift.endTime}`, trip.bus.registrationNo].filter(Boolean).join(" · ")}
                  </p>
                  {trip.conductorName && <p className="text-sm text-muted-foreground truncate">Conductor: {trip.conductorName}</p>}
                </div>
                <div className="shrink-0">{statusBadge}</div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <Stat label="Speed" value={<>{fix?.speedKmh ?? 0}<span className="text-sm font-medium"> km/h</span></>} />
                <Stat
                  label="On board"
                  value={<>{onboardCount}<span className="text-sm font-medium text-muted-foreground">/{trip.bus.capacity}</span></>}
                  hint={alightedCount > 0 ? `${alightedCount} got off` : undefined}
                />
                <Stat
                  label="GPS"
                  value={<span className={cn("text-base", fix ? "text-success" : "text-warning")}>{fix ? `±${fix.accuracy} m` : "No fix"}</span>}
                />
              </div>
              {gpsError && <Alert tone="warning">{gpsError}</Alert>}

              {pastStopAlerts.length > 0 && (
                <Alert tone="warning" title={`${pastStopAlerts.length} student(s) still on board past their stop`}>
                  <ul className="space-y-0.5">
                    {pastStopAlerts.map((a) => (
                      <li key={a.studentId} className="truncate">
                        {a.fullName}: drop at {a.expectedStopName}, now at {a.currentStopName}
                      </li>
                    ))}
                  </ul>
                </Alert>
              )}

              {trip.status === "COMPLETED" ? (
                <Alert tone="success" title="Trip completed" />
              ) : !running ? (
                <Button
                  variant="success"
                  size="lg"
                  block
                  loading={busy}
                  onClick={async () => (await tripAction("START")) && say(`Trip started. Sharing Bus ${trip.bus.busNumber} location.`)}
                  data-tour="driver-start-trip"
                >
                  <Play aria-hidden className="w-5 h-5" /> Start trip
                </Button>
              ) : (
                <div className="space-y-2">
                  {canArrive && nextStop && (
                    <Button size="lg" block loading={busy} onClick={() => tripAction("SET_STOP", idx + 1)} data-tour="driver-arrive">
                      <MapPin aria-hidden className="w-5 h-5 shrink-0" />
                      <span className="truncate">Arrived at {nextStop.name}</span>
                    </Button>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    {mapsHref ? (
                      <a href={mapsHref} target="_blank" rel="noopener noreferrer" className={linkButton({ variant: "secondary", size: "lg" })}>
                        <Navigation aria-hidden className="w-5 h-5" /> Navigate
                      </a>
                    ) : (
                      <span />
                    )}
                    <Button variant="secondary" size="lg" disabled={busy} onClick={endTrip} data-tour="driver-end-trip">
                      <Square aria-hidden className="w-5 h-5" /> End trip
                    </Button>
                  </div>
                </div>
              )}
            </Card>

            {/* SOS: always visible, red, with a word */}
            <Button variant="danger" size="lg" block onClick={() => setSosOpen(true)} data-tour="driver-sos">
              <AlertTriangle aria-hidden className="w-5 h-5" /> SOS · Report a problem
            </Button>

            {fuelBus && (
              <Button variant="secondary" size="lg" block onClick={() => setFuelOpen(true)}>
                <ReceiptText aria-hidden className="w-5 h-5" /> Add fuel bill
              </Button>
            )}

            {/* Stops */}
            {stops.length > 0 && (
              <Card>
                <h2 className="text-base font-semibold mb-2 flex items-center gap-1.5">
                  <MapPin aria-hidden className="w-4 h-4 text-primary" /> Stops
                </h2>
                <ol className="space-y-1">
                  {stops.map((s, i) => {
                    const done = running && i < idx;
                    const current = running && i === idx;
                    const pickups = duty?.manifest.filter((p) => p.boardingStopId === s.stopId && p.status !== "ABSENT").length || 0;
                    return (
                      <li
                        key={s.stopId}
                        aria-current={current ? "step" : undefined}
                        className={cn("flex items-center gap-3 min-h-11 px-2 rounded-xl", current && "bg-brand-50 dark:bg-brand-950")}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold",
                            done ? "bg-success text-white dark:text-black" : current ? "bg-primary text-primary-foreground" : "bg-subtle text-muted-foreground"
                          )}
                        >
                          {done ? <CheckCircle2 className="w-4 h-4" /> : i + 1}
                        </span>
                        <span className={cn("flex-1 min-w-0 text-sm truncate", done ? "text-muted-foreground line-through" : "font-medium")}>
                          {s.name}
                          {done && <span className="sr-only"> (passed)</span>}
                        </span>
                        {current && <Badge tone="blue">Next</Badge>}
                        {!done && !current && s.skipped && <Badge>No riders, can skip</Badge>}
                        {current && distToNext !== null && (
                          <span className="text-sm font-semibold tabular-nums text-primary shrink-0">
                            {distToNext > 999 ? `${(distToNext / 1000).toFixed(1)} km` : `${distToNext} m`}
                          </span>
                        )}
                        {pickups > 0 && (
                          <Badge className="shrink-0">
                            {pickups} <span className="sr-only">to pick up</span>
                          </Badge>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </Card>
            )}

            {/* Cabin / Gate camera (Face ID boarding): only on buses where Face ID runs (pilot) */}
            {showDriverGateCamera(locks, trip.bus.id) && (
              <DriverGateCameraConsole
                busId={trip.bus.id}
                busNumber={String(trip.bus.busNumber)}
                tripId={trip.id}
                capacity={trip.bus.capacity}
                currentStopName={nextStop?.name || ""}
                latitude={fix?.latitude ?? null}
                longitude={fix?.longitude ?? null}
                speedKmh={fix?.speedKmh ?? null}
                onboardCount={onboardCount}
                onGateDecision={refresh}
              />
            )}
          </>
        )}
      </main>

      <Sheet open={sosOpen} onClose={() => setSosOpen(false)} title="SOS: report to the transport office">
        <div className="space-y-3 pb-[env(safe-area-inset-bottom)]">
          <p className="text-sm text-muted-foreground">Your bus and current location are sent with the report.</p>
          {[
            { type: "BREAKDOWN" as const, label: "Bus breakdown", icon: Wrench },
            { type: "TRAFFIC" as const, label: "Traffic jam or road blocked", icon: Clock },
            { type: "MEDICAL" as const, label: "Medical emergency or accident", icon: ShieldAlert },
          ].map(({ type, label, icon: Icon }) => (
            <Button key={type} variant="danger" size="lg" block className="justify-start" onClick={() => sendSos(type)}>
              <Icon aria-hidden className="w-5 h-5 shrink-0" /> {label}
            </Button>
          ))}
        </div>
      </Sheet>

      {fuelOpen && fuelBus && <AddFuelBillSheet buses={[fuelBus]} onClose={() => setFuelOpen(false)} onSaved={() => {}} />}

      <MobileBottomNav navItems={navItems as any} />
      {running && (
        <div
          role="status"
          className="fixed bottom-[calc(env(safe-area-inset-bottom)+5rem)] md:bottom-6 left-4 z-40 inline-flex items-center gap-2 h-9 px-3 rounded-full bg-success text-white dark:text-black text-xs font-semibold shadow-sm"
        >
          <span aria-hidden className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-current opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-current" />
          </span>
          Sharing location
        </div>
      )}
    </div>
  );
}

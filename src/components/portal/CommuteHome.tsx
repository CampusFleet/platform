"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeftRight, ArrowRight, BusFront, CalendarOff, LogOut, Navigation, Phone, QrCode, RefreshCw, Settings } from "lucide-react";
import type { PublicRide, RideLive } from "@/lib/students/ride";
import { formatRideDateLabel, resolveRideStatus, rideTimes } from "@/lib/students/ride-times";
import { rideLiveDelayMs } from "@/lib/client/polling";
import { Alert, Badge, Button, Card, EmptyState, cn } from "@/components/ui";
import { useAttendancePolicy, boardingWays, joinWays } from "@/lib/attendance";
import { useAutoTour } from "@/components/tour/TourProvider";
import { STUDENT_HOME_TOUR_ID, studentHomeTourSteps } from "@/lib/tours/student";
import { TEACHER_COMMUTE_TOUR_ID, teacherCommuteTourSteps } from "@/lib/tours/teacher";
import { EnablePushCard } from "@/components/common/EnablePushCard";
import InterCampusInvitePrompt from "@/components/portal/InterCampusInvitePrompt";
import PendingRideCard from "@/components/portal/PendingRideCard";
import RfidLinkCard from "@/components/portal/RfidLinkCard";
import { usePaymentSync, useRazorpayReturn } from "@/components/portal/payments/usePayments";

/** Student only: confirms a ride payment on return from Razorpay and checks unfinished payments on open. */
function PaymentWatcher({ onChange }: { onChange: () => void }) {
  useRazorpayReturn(onChange);
  usePaymentSync(onChange);
  return null;
}

/**
 * Student "My Commute" home. Data is the student's own ride (lib/students/ride.ts) rendered by the
 * server page; the live part (/api/students/ride/live) refreshes adaptively while visible and online
 * (15–18 s live, 45–60 s scheduled, 5 min ended/cancelled/no ride).
 * Stages: day off · no bus · ride (before / on board) · done for today.
 * The pass card shows bus number, route, stop and time only: never a trip id or trip code.
 */

const RESUME_COOLDOWN_MS = 4_000;

function to12h(t: string | null) {
  if (!t) return null;
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** Link styled like the kit Button (the kit has no link variant yet). */
const linkButton = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "bg-card border border-border text-foreground hover:bg-subtle",
};
const linkBase =
  "inline-flex items-center justify-center gap-2 font-semibold min-w-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export default function CommuteHome({
  ride: initialRide,
  live: initialLive,
  dayOff,
  dayName,
  audience = "student",
}: {
  ride: PublicRide;
  live: RideLive;
  dayOff: boolean;
  dayName: string;
  /** teacher: /api/teacher/ride*, no student-only links (live map, QR pass), seat shown once assigned. */
  audience?: "student" | "teacher";
}) {
  const api = audience === "teacher" ? "/api/teacher/ride" : "/api/students/ride";
  const teacher = audience === "teacher";
  const [ride, setRide] = useState(initialRide);
  const [live, setLive] = useState(initialLive);
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const lastLiveFetchRef = useRef(0);
  const liveRef = useRef(initialLive);
  const rideRef = useRef(initialRide);
  rideRef.current = ride;
  const { locks } = useAttendancePolicy();
  useAutoTour(teacher ? TEACHER_COMMUTE_TOUR_ID : STUDENT_HOME_TOUR_ID, teacher ? teacherCommuteTourSteps : studentHomeTourSteps(locks), ride.hasRide);

  const refreshLive = useCallback(async () => {
    lastLiveFetchRef.current = Date.now();
    try {
      const r = await fetch(`${api}/live`, { cache: "no-store" });
      const d = await r.json();
      if (d.success) {
        liveRef.current = d.live;
        setLive(d.live);
      }
    } catch {
      /* keep last value */
    }
  }, [api]);

  const refreshAll = async () => {
    setRefreshing(true);
    try {
      const r = await fetch(api, { cache: "no-store" });
      const d = await r.json();
      if (d.success) setRide(d.ride);
      await refreshLive();
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  // Adaptive jittered polling: 15–18 s when live, 45–60 s when scheduled, 5 min when ended/cancelled/no ride.
  useEffect(() => {
    if (!ride.hasRide) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (!alive) return;
      if (timer) clearTimeout(timer);
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const cur = liveRef.current;
      const effStatus = resolveRideStatus(cur.status, rideRef.current, rideRef.current.reservationStatus ?? null, Date.now());
      const delay = rideLiveDelayMs({ status: effStatus, bus: cur.bus }, "commute");
      timer = setTimeout(async () => {
        if (document.visibilityState === "visible" && (typeof navigator === "undefined" || navigator.onLine !== false)) {
          await refreshLive();
        }
        schedule();
      }, delay);
    };
    schedule();
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastLiveFetchRef.current >= RESUME_COOLDOWN_MS) {
        if (timer) clearTimeout(timer);
        void refreshLive().finally(schedule);
      }
    };
    const onOnline = () => {
      if (timer) clearTimeout(timer);
      void refreshLive().finally(schedule);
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
  }, [ride.hasRide, refreshLive]);

  const ways = boardingWays(locks);

  // Pay per trip (fares F5): a ride waiting for payment shows only shift, time and fare; bus details after payment.
  const pendingCard = !teacher && ride.paymentPending ? <PendingRideCard ride={ride.paymentPending} /> : null;
  const watcher = teacher ? null : <PaymentWatcher onChange={refreshAll} />;

  const awayNotice = ride.interCampusNotice;
  const formatShortDate = (d: string | null) => {
    if (!d) return null;
    try {
      return new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
    } catch {
      return d;
    }
  };
  const awayBanner = awayNotice ? (
    <Alert tone="info" title={`Inter-campus trip: ${awayNotice.title}`}>
      {awayNotice.originCampusName && awayNotice.destinationCampusName
        ? `${awayNotice.originCampusName} → ${awayNotice.destinationCampusName}. `
        : ""}
      {awayNotice.pausedScopes.includes("FULL_DAY")
        ? "Your regular daily bus is paused today."
        : awayNotice.pausedScopes.includes("HOME_TO_CAMPUS") && awayNotice.pausedScopes.includes("CAMPUS_TO_HOME")
          ? "Your regular morning and evening buses are paused today."
          : awayNotice.pausedScopes.includes("HOME_TO_CAMPUS")
            ? "Your regular morning pickup is paused today."
            : "Your regular evening bus home is paused today."}
      {awayNotice.returnDate
        ? ` Returning ${formatShortDate(awayNotice.returnDate)}${awayNotice.returnDepartureTime ? ` at ${to12h(awayNotice.returnDepartureTime)}` : ""}.`
        : ""}
      {!teacher ? " Paused regular rides are never charged." : ""}
    </Alert>
  ) : null;

  // Even on a holiday/day off, an occasional Super Admin inter-campus trip or away notice must show.
  if (!ride.hasRide && !pendingCard && awayNotice) {
    return (
      <div className="space-y-4">
        {watcher}
        <InterCampusInvitePrompt onResponded={refreshAll} />
        <Card>
          <EmptyState
            icon={<ArrowLeftRight className="w-6 h-6" />}
            title={`On inter-campus trip`}
            action={
              <Button variant="secondary" onClick={refreshAll} loading={refreshing}>
                <RefreshCw aria-hidden className="w-4 h-4" /> Refresh
              </Button>
            }
          >
            {awayNotice.title}
            {awayNotice.originCampusName && awayNotice.destinationCampusName
              ? ` (${awayNotice.originCampusName} → ${awayNotice.destinationCampusName})`
              : ""}
            . Your regular daily bus is paused today
            {awayNotice.returnDate
              ? ` and resumes after your return on ${formatShortDate(awayNotice.returnDate)}${awayNotice.returnDepartureTime ? ` at ${to12h(awayNotice.returnDepartureTime)}` : ""}`
              : ""}
            .
          </EmptyState>
        </Card>
      </div>
    );
  }

  if (dayOff && !ride.hasRide && !pendingCard) {
    return (
      <div className="space-y-4">
        <InterCampusInvitePrompt onResponded={refreshAll} />
        <Card>
          <EmptyState icon={<CalendarOff className="w-6 h-6" />} title={`No bus today (${dayName.charAt(0) + dayName.slice(1).toLowerCase()})`}>
            Your class timetable has no transport today. Check again tomorrow.
          </EmptyState>
        </Card>
      </div>
    );
  }

  if (!ride.hasRide && pendingCard) {
    return (
      <div className="space-y-4">
        {watcher}
        <InterCampusInvitePrompt onResponded={refreshAll} />
        {pendingCard}
      </div>
    );
  }

  if (!ride.hasRide) {
    return (
      <div className="space-y-4">
        <InterCampusInvitePrompt onResponded={refreshAll} />
        <Card>
          {watcher}
          <EmptyState
            icon={<BusFront className="w-6 h-6" />}
            title="No bus assigned yet"
            action={
              <div className="flex flex-col sm:flex-row justify-center gap-2">
                <Button variant="secondary" onClick={refreshAll} loading={refreshing}>
                  <RefreshCw aria-hidden className="w-4 h-4" /> Check again
                </Button>
                <Link href={teacher ? "/teacher/settings" : "/portal/settings"} className={cn(linkBase, "h-11 px-4 rounded-xl text-sm text-primary hover:bg-subtle")}>
                  <Settings aria-hidden className="w-4 h-4" /> {teacher ? "Set my bus" : "Check my pickup stop"}
                </Link>
              </div>
            }
          >
            {teacher
              ? "Choose your route, stop and shifts in Settings. Your bus shows here once the boarding chart adds you."
              : "Seats are assigned from the boarding chart before each shift. Your bus shows here once it is ready."}
          </EmptyState>
        </Card>
      </div>
    );
  }

  const effectiveStatus =
    nowMs != null
      ? resolveRideStatus(live.status, ride, ride.reservationStatus ?? null, nowMs)
      : ride.reservationStatus === "ABSENT" && (live.status === "SCHEDULED" || live.status === "DELAYED")
        ? "COMPLETED"
        : live.status;
  const done = effectiveStatus === "COMPLETED";
  const cancelled = effectiveStatus === "CANCELLED";
  const isAbsent = done && !live.boarded && ride.reservationStatus === "ABSENT";
  const gpsLive = Boolean(live.bus && live.bus.ageSeconds <= 180);
  const myStop = ride.stops.find((s) => s.id === ride.myStopId) || null;
  const times = rideTimes(ride, live.delayMinutes);
  const atStop = to12h(times.atMyStop);
  const departs = to12h(times.departs);
  const reaches = to12h(times.reaches);
  const seatText =
    live.seat && (live.boarded || teacher)
      ? `Seat ${live.seat}`
      : live.boarded
        ? "On board"
        : isAbsent
          ? "Marked absent"
          : done
            ? "Did not check in"
            : teacher
              ? "Being assigned"
              : "Shown after check-in";

  const dateLabel = formatRideDateLabel(ride.tripDate, nowMs);
  const shiftFallback = dateLabel && dateLabel !== "Today" ? "Scheduled bus" : "Today's bus";

  const status = done ? (
    <Badge>Trip ended</Badge>
  ) : cancelled ? (
    <Badge tone="red">Cancelled</Badge>
  ) : live.boarded ? (
    <Badge tone="green" dot>On board</Badge>
  ) : gpsLive ? (
    <Badge tone="green" dot>Live</Badge>
  ) : (
    <Badge tone="blue">Scheduled</Badge>
  );

  return (
    <div className="space-y-4">
      {watcher}
      <InterCampusInvitePrompt onResponded={refreshAll} />
      {pendingCard}
      {awayBanner}
      {/* Push for roll calls and bus alerts; hides itself when push is on, blocked or dismissed. */}
      {!teacher && <EnablePushCard tour="student-push-card" message="Get the roll call and bus alerts on this phone, even when the app is closed." />}
      {/* Today's bus: the clearest thing on the screen. */}
      <Card className="space-y-4">
        <div className="flex items-start justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-foreground truncate">
              {ride.shiftName || shiftFallback}{dateLabel ? ` · ${dateLabel}` : ""}
            </p>
            <h2 data-tour="student-bus-number" className="text-4xl font-black tabular-nums text-foreground leading-tight truncate">
              {ride.busNumber ? `Bus ${ride.busNumber}` : "Your bus"}
            </h2>
            <p className="text-sm font-semibold text-foreground truncate">{ride.routeName || "Route not set"}</p>
            {(ride.busModel || ride.registrationNo) && (
              <p className="text-xs text-muted-foreground truncate">{[ride.busModel, ride.registrationNo].filter(Boolean).join(" · ")}</p>
            )}
          </div>
          <div className="shrink-0">{status}</div>
        </div>

        <dl className="grid grid-cols-2 gap-3">
          <div data-tour="student-departs" className="min-w-0 rounded-xl bg-subtle p-3">
            <dt className="text-xs font-medium text-muted-foreground">Departs</dt>
            <dd className="text-2xl font-bold tabular-nums text-foreground truncate">{departs ?? "Not set"}</dd>
            {live.delayMinutes > 0 && <dd className="text-xs font-medium text-warning">{live.delayMinutes} min late</dd>}
          </div>
          <div className="min-w-0 rounded-xl bg-subtle p-3">
            <dt className="text-xs font-medium text-muted-foreground">{times.estimated ? "At your stop (est.)" : "At your stop"}</dt>
            <dd className="text-2xl font-bold tabular-nums text-foreground truncate">{atStop ?? "Not set"}</dd>
          </div>
          <div data-tour="student-reaches" className="col-span-2 min-w-0 flex items-center justify-between gap-3 rounded-xl bg-subtle p-3">
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted-foreground">{times.reachLabel}{times.estimated ? " (estimated)" : ""}</dt>
              <dd className="text-2xl font-bold tabular-nums text-foreground truncate">{reaches ? `About ${reaches}` : "Not set"}</dd>
            </div>
            {times.rideMinutes != null && <dd className="shrink-0 text-sm font-medium text-muted-foreground">{times.rideMinutes} min ride</dd>}
          </div>
          <div data-tour="student-pickup-stop" className="col-span-2 min-w-0 rounded-xl bg-subtle p-3">
            <dt className="text-xs font-medium text-muted-foreground">Pickup stop</dt>
            <dd className="text-base font-semibold text-foreground truncate">{myStop?.name || "Not set"}</dd>
            {ride.myStopLandmark && <dd className="text-xs text-muted-foreground truncate">Near {ride.myStopLandmark}</dd>}
          </div>
          <div data-tour="student-seat" className="col-span-2 min-w-0 flex items-center justify-between gap-3 px-1">
            <dt className="text-xs font-medium text-muted-foreground">Seat</dt>
            <dd className="text-sm font-semibold text-foreground truncate">{seatText}</dd>
          </div>
        </dl>

        {done && (
          <Alert tone={isAbsent ? "warning" : "info"} title={isAbsent ? "Done for today — missed ride" : "Done for today"}>
            {ride.cancelledReturnNote ? `${ride.cancelledReturnNote} ` : isAbsent ? "You were marked absent on this trip. " : "This trip has ended. "}
            Your next scheduled bus will appear here once tomorrow&apos;s chart is ready.
          </Alert>
        )}
        {!teacher && !live.boarded && !done && !cancelled && (
          <p className="text-sm text-muted-foreground">{ways.length ? `When you board, ${joinWays(ways)}.` : "The conductor checks you in when you board."}</p>
        )}
        {cancelled && (
          <Alert tone="danger" title="This trip was cancelled">
            Contact the transport office if you still need to travel.
          </Alert>
        )}

        {!teacher && !done && !cancelled && (
          <Link data-tour="student-show-pass" href="/portal/qr" className={cn(linkBase, linkButton.primary, "w-full h-14 px-5 rounded-2xl text-base")}>
            <QrCode aria-hidden className="w-5 h-5 shrink-0" />
            <span className="truncate">How to board</span>
          </Link>
        )}
      </Card>

      {/* Link a new RFID card; hides itself unless RFID is live on this student's bus and they have no card. */}
      {!teacher && <RfidLinkCard />}

      {(!done || ride.conductor?.phone) && (
        <nav aria-label="More for today" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {!teacher && !done && !cancelled && (
            <RowLink tour="student-live-map" href="/portal/radar" icon={<Navigation className="w-5 h-5 text-primary" />} title="Live bus map" />
          )}
          {ride.conductor?.phone ? (
            <RowLink
              tour="student-call-conductor"
              href={`tel:${ride.conductor.phone}`}
              external
              icon={<Phone className="w-5 h-5 text-success" />}
              title={`Call conductor${ride.conductor.name ? ` (${ride.conductor.name})` : ""}`}
            />
          ) : !done && !cancelled ? (
            <div className="flex items-center gap-3 min-h-[56px] px-4 rounded-2xl border border-dashed border-border text-sm text-muted-foreground">
              <Phone aria-hidden className="w-5 h-5 shrink-0" /> Conductor not assigned yet
            </div>
          ) : null}
          {!teacher && !done && !cancelled && (
            <RowLink
              href="/portal/leave-early"
              icon={<LogOut className="w-5 h-5 text-warning" />}
              title="Need to leave early?"
              sub="Ask your teacher for an earlier bus home"
              className="sm:col-span-2"
            />
          )}
        </nav>
      )}

      <div className="flex justify-end">
        <Button variant="ghost" onClick={refreshAll} loading={refreshing}>
          <RefreshCw aria-hidden className="w-4 h-4" /> Refresh
        </Button>
      </div>
    </div>
  );
}

function RowLink({ href, icon, title, sub, external, className, tour }: { href: string; icon: React.ReactNode; title: string; sub?: string; external?: boolean; className?: string; tour?: string }) {
  const cls = cn(
    "flex items-center justify-between gap-3 min-h-[56px] px-4 py-3 rounded-2xl bg-card border border-border shadow-sm hover:bg-subtle min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    className
  );
  const body = (
    <>
      <span className="flex items-center gap-3 min-w-0">
        <span aria-hidden className="shrink-0">{icon}</span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-foreground truncate">{title}</span>
          {sub && <span className="block text-xs text-muted-foreground truncate">{sub}</span>}
        </span>
      </span>
      <ArrowRight aria-hidden className="w-4 h-4 shrink-0 text-muted-foreground" />
    </>
  );
  return external ? (
    <a href={href} className={cls} data-tour={tour}>
      {body}
    </a>
  ) : (
    <Link href={href} className={cls} data-tour={tour}>
      {body}
    </Link>
  );
}

"use client";

import React from "react";
import Link from "next/link";
import { QrCode, FileText, LayoutGrid, ShieldCheck, AlertTriangle, Lock, ChevronRight, BellRing, IdCard } from "lucide-react";
import { useConductorContext } from "@/components/conductor/ConductorContext";
import { Alert, Badge, Card, PageHeader, Stat } from "@/components/ui";
import { linkButton, THUMB_BAR, THUMB_BAR_INNER, THUMB_BAR_SPACER } from "@/components/conductor/crewStyles";
import { useAttendancePolicy } from "@/lib/attendance";
import { useAutoTour } from "@/components/tour/TourProvider";
import { CONDUCTOR_HUB_TOUR_ID, conductorHubTourSteps } from "@/lib/tours/conductor";
import { RollCallCard } from "@/components/conductor/RollCallCard";
import { useStaffPassColour } from "@/lib/boarding/use-pass-colour";
import { ColourCheckNote, passColourStyle } from "@/components/scanner/PassColourMatch";
import { EnablePushCard } from "@/components/common/EnablePushCard";

/** Conductor hub: today's run at a glance, then the tools. "Scan a pass" sits in thumb reach. */
export default function ConductorHubPage() {
  const { duty, bus, route, shift, activeTrip, tripBookings, boardedCount, outsideCount, unseatedCount, absentCount, pendingHaltRequests, activeDepartureAlert } =
    useConductorContext();
  const { rules } = useAttendancePolicy();
  const passColour = useStaffPassColour();
  const trip = duty?.trip;
  useAutoTour(CONDUCTOR_HUB_TOUR_ID, conductorHubTourSteps, Boolean(activeTrip));

  const modules: { title: string; description: string; icon: React.ElementType; href: string; badge?: React.ReactNode }[] = [
    {
      title: "Passenger manifest",
      description: "Today's boarding chart with photos, stops and status.",
      icon: FileText,
      href: "/conductor/manifest",
      badge: activeDepartureAlert ? (
        <Badge tone="red">
          <BellRing aria-hidden className="w-3.5 h-3.5" /> Alarm on
        </Badge>
      ) : undefined,
    },
    { title: "Live check-in QR", description: "Students of your bus scan it if GPS or Face ID does not work.", icon: QrCode, href: "/conductor/bus-qr" },
    { title: "Live seat map", description: "Seats taken, free, and students still waiting for a seat.", icon: LayoutGrid, href: "/conductor/seat-map" },
    {
      title: "Wait requests",
      description: "Late students asking the bus to wait.",
      icon: AlertTriangle,
      href: "/conductor/late-requests",
      badge: pendingHaltRequests > 0 ? <Badge tone="amber" dot>{pendingHaltRequests} waiting</Badge> : undefined,
    },
    { title: "Attendance audit", description: "Every boarding record for this trip.", icon: ShieldCheck, href: "/conductor/audit" },
  ];

  const capacity = bus?.capacity || 0;
  const pct = capacity ? Math.min(100, Math.round((boardedCount / capacity) * 100)) : 0;
  const status =
    activeTrip?.status === "IN_PROGRESS"
      ? { tone: "green" as const, label: "On the road", dot: true }
      : activeTrip?.status === "COMPLETED"
        ? { tone: "neutral" as const, label: "Completed", dot: false }
        : { tone: "amber" as const, label: "Not started", dot: false };
  const alerts = duty?.pastStopAlerts ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span data-tour="conductor-hub-bus">{bus?.busNumber ? `Bus ${bus.busNumber}` : "Conductor hub"}</span>}
        description={
          [shift?.name, shift?.startTime && `${shift.startTime}–${shift.endTime}`, route?.name].filter(Boolean).join(" · ") || undefined
        }
        actions={
          <>
            <Badge tone={status.tone} dot={status.dot}>{status.label}</Badge>
            {trip?.manifestLocked && (
              <Badge tone="amber">
                <Lock aria-hidden className="w-3.5 h-3.5" /> Chart final
              </Badge>
            )}
          </>
        }
      />
      {trip?.driverName && <p className="-mt-3 text-sm text-muted-foreground truncate">Driver: {trip.driverName}</p>}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" data-tour="conductor-hub-stats">
        <Stat label="On chart" value={tripBookings.length - absentCount} />
        <Stat label="Boarded" value={boardedCount} hint={capacity ? `${pct}% of seats` : undefined} />
        <Stat label="Not boarded" value={outsideCount} />
        <Stat label="No seat yet" value={unseatedCount} />
      </div>

      <EnablePushCard tour="conductor-push-card" message="Get roll call answers, wait requests and SOS alerts on this phone, even when the app is closed." />

      {activeTrip && activeTrip.status !== "COMPLETED" && <RollCallCard tripId={activeTrip.id} />}

      {alerts.length > 0 && (
        <Alert tone="warning" title={`${alerts.length} student(s) still on board past their stop`}>
          <ul className="space-y-0.5">
            {alerts.map((a) => (
              <li key={a.studentId} className="truncate">
                {a.fullName}: drop at {a.expectedStopName}, now at {a.currentStopName}
              </li>
            ))}
          </ul>
        </Alert>
      )}

      <nav aria-label="Conductor tools" data-tour="conductor-hub-tools">
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {modules.map(({ title, description, icon: Icon, href, badge }) => (
            <li key={href}>
              <Link
                href={href}
                className="flex items-center gap-3 p-4 rounded-2xl bg-card border border-border shadow-sm min-w-0 hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-base font-semibold text-foreground truncate">{title}</span>
                    {badge}
                  </span>
                  <span className="block text-sm text-muted-foreground truncate">{description}</span>
                </span>
                <ChevronRight aria-hidden className="w-5 h-5 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <Card data-tour="conductor-hub-card-check" className="flex items-start gap-3">
        <span aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-subtle text-muted-foreground flex items-center justify-center">
          <IdCard className="w-5 h-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-foreground">No phone? Check bus cards</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Ask two or more students to show their bus pass together. Same colour at the same second, clock running, photo matches the face, and your bus number.
          </p>
        </div>
      </Card>
      <div className={THUMB_BAR_SPACER} />
      <div className={THUMB_BAR}>
        <div className={THUMB_BAR_INNER}>
          <Link href="/conductor/scanner" className={linkButton({ size: "lg", block: true })} style={passColourStyle(passColour)} data-tour="conductor-hub-scan">
            <QrCode aria-hidden className="w-5 h-5" />
            {rules.conductorScannerRole === "PRIMARY" ? "Scan a pass" : "Scan a pass (backup)"}
          </Link>
          <ColourCheckNote colour={passColour} className="mt-1 text-xs text-center text-muted-foreground" />
        </div>
      </div>
    </div>
  );
}

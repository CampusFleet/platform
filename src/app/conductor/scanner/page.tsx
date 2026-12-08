"use client";

import React, { useState } from "react";
import { useConductorContext } from "@/components/conductor/ConductorContext";
import { QRPassScanner } from "@/components/scanner/QRPassScanner";
import { BellRing, QrCode, VolumeX } from "lucide-react";
import { Badge, Button, EmptyState } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { CONDUCTOR_SCANNER_TOUR_ID, conductorScannerTourSteps } from "@/lib/tours/conductor";

export default function ScannerPage() {
  const {
    activeTrip, bus, tripBookings, students,
    pendingCount, outsideCount, onboardConfirmedCount, runningCount,
    activeDepartureAlert, triggerDepartureAlert, dismissDepartureAlert,
    showToast
  } = useConductorContext();

  const [isAlertSubmitting, setIsAlertSubmitting] = useState(false);
  useAutoTour(CONDUCTOR_SCANNER_TOUR_ID, conductorScannerTourSteps, Boolean(activeTrip));

  if (!activeTrip) {
    return (
      <EmptyState className="mt-10" icon={<QrCode className="w-6 h-6" />} title="No trip right now">
        The scanner opens once you have a trip for today.
      </EmptyState>
    );
  }

  const unboardedStudents = outsideCount !== undefined ? outsideCount : pendingCount;

  // Departure alarm: shown right under the scanner header so it never covers the camera or the queue.
  const alarmBar = (
    <div className="px-3 py-2 bg-card border-b border-border">
      {activeDepartureAlert ? (
        <div className="max-w-xl mx-auto flex items-center gap-2 min-w-0" role="status">
          <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden>
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-danger opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-danger" />
          </span>
          <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-semibold text-danger">Alarm ringing</span>
            <Badge tone="green">{onboardConfirmedCount} in bus</Badge>
            {runningCount > 0 && <Badge tone="amber">{runningCount} running</Badge>}
          </div>
          <Button
            variant="secondary"
            className="shrink-0"
            data-tour="conductor-scan-alarm"
            loading={isAlertSubmitting}
            onClick={async () => {
              setIsAlertSubmitting(true);
              await dismissDepartureAlert();
              setIsAlertSubmitting(false);
            }}
          >
            <VolumeX aria-hidden className="w-4 h-4" /> Stop
          </Button>
        </div>
      ) : (
        <div className="max-w-xl mx-auto flex items-center gap-2 min-w-0">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground truncate">
            <span className="font-semibold text-foreground tabular-nums">{unboardedStudents}</span> not on the bus yet
          </p>
          <Button
            variant="danger"
            className="shrink-0"
            data-tour="conductor-scan-alarm"
            loading={isAlertSubmitting}
            title="Rings the phones of students who are not on the bus"
            onClick={async () => {
              setIsAlertSubmitting(true);
              await triggerDepartureAlert(
                `🚨 Bus ${bus?.busNumber || "Campus Bus"} is departing immediately! Please board now.`
              );
              setIsAlertSubmitting(false);
            }}
          >
            <BellRing aria-hidden className="w-4 h-4" /> Sound alarm
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-[100] bg-black flex flex-col">
      <QRPassScanner
        trip={activeTrip}
        bookings={tripBookings}
        students={students}
        fullScreenMode={true}
        backHref="/conductor"
        headerSlot={alarmBar}
        onAttendanceSuccess={(name, method) => {
          showToast(`${name} boarded (${method}).`);
        }}
      />
    </div>
  );
}

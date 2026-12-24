"use client";

import React, { useCallback } from "react";
import { QrCode } from "lucide-react";
import { Alert, Card, CardHeader, PageHeader, useToast } from "@/components/ui";
import { QRPassScanner } from "@/components/scanner/QRPassScanner";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TM_SCAN_TOUR_ID, tmScanTourSteps } from "@/lib/tours/transport-manager";
import { guideHref } from "@/lib/guides/guide-href";

/**
 * /transport-manager/scan: a manager scans a student's bus pass (or types a student ID) without
 * picking a bus. POST /api/boarding/scan is called without a trip; the server finds the student's own
 * booking today (run in progress, else the next scheduled one), shows photo, fee status, bus and seat,
 * and boards them on that run after the face check.
 */
export function ManagerPassScanView() {
  const toast = useToast();
  useAutoTour(TM_SCAN_TOUR_ID, tmScanTourSteps);

  const onBoarded = useCallback(
    (studentName: string) => {
      toast(`${studentName} is boarded.`, { tone: "success" });
    },
    [toast]
  );

  return (
    <div className="max-w-screen-sm mx-auto space-y-4 pb-4">
      <PageHeader title="Scan a pass" description="Check a pass and board the student." />

      <Card data-tour="tm-scan-intro">
        <CardHeader
          icon={<QrCode className="w-5 h-5" />}
          title="Any student, their own bus"
          subtitle="Scan to see photo, fees, bus and seat."
          info={{ text: "After the scan you see the student's photo, fee status, and their bus and seat today.", href: guideHref("transport_manager") }}
        />
      </Card>

      <div data-tour="tm-scan-scanner" className="min-w-0">
        <QRPassScanner bookings={[]} students={[]} onAttendanceSuccess={onBoarded} />
      </div>

      <div data-tour="tm-scan-help">
        <Alert tone="info" title="No bus booked today?">
          The scan says so and nobody is boarded. Ask the transport office to give the student a bus first.
        </Alert>
      </div>
    </div>
  );
}

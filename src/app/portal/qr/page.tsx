"use client";
import React, { useCallback, useEffect, useState } from "react";
import { CreditCard, MonitorSmartphone, QrCode, ScanFace, ScanLine } from "lucide-react";
import { useAttendancePolicy } from "@/lib/attendance";
import { Alert, Button, Card, LinkButton, PageHeader, Skeleton } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { STUDENT_BOARD_TOUR_ID, studentBoardTourSteps } from "@/lib/tours/student";
import { BusFaceScan } from "@/components/portal/BusFaceScan";
import { GpsCheckInCard } from "@/components/portal/GpsCheckInCard";
import RfidLinkCard from "@/components/portal/RfidLinkCard";
import InterCampusInvitePrompt from "@/components/portal/InterCampusInvitePrompt";
import { busName } from "@/lib/boarding/check-in-copy";
/**
 * "How to board" (docs/BOARDING_LAYERS.md, screen copy). Built from GET /api/students/boarding-options:
 * GPS check-in first, Face ID only on a pilot bus that covers the student's bus, RFID and the ESP32 door screen
 * when on, then the always-on backups (conductor's QR, bus pass). Each card has a data-tour anchor
 * (src/lib/tours/student.ts).
 */
interface Options {
  bus: { busNumber: string; shiftName: string | null; seatNumber: string | null; departs: string | null } | null;
  methods: { gps: boolean; gpsRadiusM: number; faceIdOnMyBus: boolean; rfid: boolean; esp32: boolean };
}

export default function HowToBoardPage() {
  const { locks } = useAttendancePolicy();
  const [options, setOptions] = useState<Options | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/students/boarding-options", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data?.success) throw new Error();
      setOptions({ bus: data.bus ?? null, methods: data.methods });
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // Until the options load (or if they fail), fall back to the campus settings; Face ID then waits for the bus.
  const methods = options?.methods ?? { gps: locks.gps, gpsRadiusM: locks.gpsRadiusM, faceIdOnMyBus: false, rfid: locks.rfid, esp32: locks.dynamicQr };
  const bus = options?.bus ?? null;
  useAutoTour(STUDENT_BOARD_TOUR_ID, studentBoardTourSteps, !loading);

  return (
    <div className="w-full max-w-screen-sm mx-auto space-y-4">
      <PageHeader
        title="How to board"
        description={bus ? [busName(bus.busNumber), bus.seatNumber ? `Seat ${bus.seatNumber}` : null, bus.shiftName, bus.departs].filter(Boolean).join(" · ") : undefined}
      />
      <InterCampusInvitePrompt />
      {loadError && (
        <Alert
          tone="warning"
          action={
            <Button size="md" variant="secondary" onClick={load}>
              Try again
            </Button>
          }
        >
          Could not load your bus right now.
        </Alert>
      )}
      {loading && !options ? (
        <Card className="space-y-3" aria-busy="true">
          <span className="sr-only">Loading how to board</span>
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-14 w-full rounded-xl" />
        </Card>
      ) : (
        <ul className="space-y-3">
          {methods.gps && (
            <li>
              <GpsCheckInCard onBoarded={load} />
            </li>
          )}
          {methods.faceIdOnMyBus && (
            <MethodCard
              tour="student-board-face"
              icon={<ScanFace className="w-6 h-6" />}
              title="Face ID at the door"
              text="Look at the camera above the door as you get on. Nothing to show or scan."
            />
          )}
          {methods.faceIdOnMyBus && (
            <li>
              <BusFaceScan />
            </li>
          )}
          {methods.rfid && (
            <MethodCard
              tour="student-board-rfid"
              icon={<CreditCard className="w-6 h-6" />}
              title="Tap your RFID card"
              text="Tap your campus card on the reader at the bus door."
            />
          )}
          {/* Hides itself (empty li is display:none) unless the student has no card and RFID is live on their bus. */}
          <li className="empty:hidden">
            <RfidLinkCard />
          </li>
          {methods.esp32 && (
            <MethodCard
              tour="student-board-door"
              icon={<MonitorSmartphone className="w-6 h-6" />}
              title="Scan the bus door screen"
              text="Scan the QR on the screen at your bus door."
              action={
                <LinkButton href="/portal/qr/scan" variant="secondary" className="mt-3 w-full sm:w-auto">
                  <ScanLine aria-hidden className="w-4 h-4" /> Open scanner
                </LinkButton>
              }
            />
          )}
        </ul>
      )}
      <section aria-labelledby="board-backup" className="space-y-3">
        <h2 id="board-backup" className="text-base font-semibold text-foreground">
          If that does not work
        </h2>
        <ul className="space-y-3">
          <MethodCard
            tour="student-board-conductor-qr"
            icon={<ScanLine className="w-6 h-6" />}
            title="Scan the conductor's QR"
            text="Ask your conductor to show the live QR. It works only for your own bus."
            muted
            action={
              <LinkButton href="/portal/qr/scan" variant="secondary" className="mt-3 w-full sm:w-auto">
                <ScanLine aria-hidden className="w-4 h-4" /> Open scanner
              </LinkButton>
            }
          />
          <MethodCard
            tour="student-board-fallback"
            icon={<QrCode className="w-6 h-6" />}
            title="Show my bus pass"
            text="The conductor scans it or checks it against other students' cards."
            muted
            action={
              <LinkButton data-tour="student-board-pass" href="/portal/qr/show" variant="secondary" className="mt-3 w-full sm:w-auto">
                <QrCode aria-hidden className="w-4 h-4" /> Show my bus pass
              </LinkButton>
            }
          />
        </ul>
      </section>
    </div>
  );
}

/** One boarding method card. `tour` sets data-tour on the card for the coach-mark tour. */
function MethodCard({
  tour,
  icon,
  title,
  text,
  action,
  muted,
}: {
  tour: string;
  icon: React.ReactNode;
  title: string;
  text: string;
  action?: React.ReactNode;
  muted?: boolean;
}) {
  return (
    <li>
      <Card data-tour={tour} className="flex items-start gap-3">
        <div
          aria-hidden
          className={
            muted
              ? "w-11 h-11 shrink-0 rounded-xl bg-subtle text-muted-foreground flex items-center justify-center"
              : "w-11 h-11 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950/40 text-primary flex items-center justify-center"
          }
        >
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-foreground">{title}</h3>
          <p className="text-sm text-muted-foreground mt-0.5">{text}</p>
          {action}
        </div>
      </Card>
    </li>
  );
}

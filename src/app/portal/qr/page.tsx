"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, CreditCard, QrCode, ScanFace, ScanLine, UserCheck } from "lucide-react";
import { useAttendancePolicy } from "@/lib/attendance";
import { Card, LinkButton, PageHeader, cn } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { STUDENT_BOARD_TOUR_ID, studentBoardTourSteps } from "@/lib/tours/student";
import { BusFaceScan } from "@/components/portal/BusFaceScan";
import InterCampusInvitePrompt from "@/components/portal/InterCampusInvitePrompt";

/**
 * Boarding hub. One card per boarding method the transport office has switched on
 * (transport_settings.validation_locks); nothing is shown for a method that is off.
 * Each card carries a data-tour anchor for the "How to board" coach-mark tour (src/lib/tours/student.ts).
 */
export default function QRConnectPage() {
  const { locks } = useAttendancePolicy();

  const count = [locks.faceId, locks.staticQr, locks.rfid].filter(Boolean).length;
  // The bus QR scanner is the main action when it is on. The QR pass is a backup shown to staff (fallback card).
  const primaryKey = locks.staticQr ? "scan" : undefined;
  useAutoTour(STUDENT_BOARD_TOUR_ID, studentBoardTourSteps);
  return (
    <div className="w-full max-w-screen-sm mx-auto space-y-4">
      <PageHeader
        title="How to board"
        description={count > 1 ? "Any of these works. Use the one that is easiest at your bus." : "This is how your bus checks you in."}
      />

      <InterCampusInvitePrompt />

      <ul className="space-y-3">
        {locks.faceId && (
          <MethodCard
            tour="student-board-face"
            icon={<ScanFace className="w-6 h-6" />}
            title="Face ID at the door"
            text="Look at the camera above the door as you get on. Nothing to show or scan."
          />
        )}
        {locks.faceId && (
          <li>
            <BusFaceScan />
          </li>
        )}
        {locks.staticQr && (
          <MethodCard
            tour="student-board-scan"
            icon={<ScanLine className="w-6 h-6" />}
            title="Scan the bus QR"
            text="Scan the QR on the bus door or your seat with your phone."
            href="/portal/qr/scan"
            action="Open scanner"
            primary={primaryKey === "scan"}
          />
        )}
        {locks.rfid && (
          <MethodCard
            tour="student-board-rfid"
            icon={<CreditCard className="w-6 h-6" />}
            title="Tap your RFID card"
            text="Tap your campus card on the reader at the bus door."
          />
        )}
        <li>
          <Card data-tour="student-board-fallback" className="flex items-start gap-3">
            <div aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-subtle text-muted-foreground flex items-center justify-center">
              <UserCheck className="w-6 h-6" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-semibold text-foreground">{count ? "If that does not work" : "Conductor check-in"}</h2>
              <p className="text-sm text-muted-foreground mt-0.5">The conductor can check you in from the passenger list using your pass photo.</p>
              <p className="text-sm text-muted-foreground mt-2">Show this to the conductor or a transport manager.</p>
              <LinkButton data-tour="student-board-pass" href="/portal/qr/show" className="mt-3 w-full sm:w-auto">
                <QrCode aria-hidden className="w-4 h-4" /> Show my bus pass
              </LinkButton>
            </div>
          </Card>
        </li>
      </ul>
    </div>
  );
}

/** One boarding method card. `tour` sets data-tour on the card for the coach-mark tour. */
function MethodCard({
  tour,
  icon,
  title,
  text,
  href,
  action,
  primary,
}: {
  tour: string;
  icon: React.ReactNode;
  title: string;
  text: string;
  href?: string;
  action?: string;
  primary?: boolean;
}) {
  return (
    <li>
      <Card data-tour={tour} className="flex items-start gap-3">
        <div aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950/40 text-primary flex items-center justify-center">
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          <p className="text-sm text-muted-foreground mt-0.5">{text}</p>
          {href && (
            <Link
              href={href}
              className={cn(
                "mt-3 inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                primary ? "bg-primary text-primary-foreground hover:bg-primary/90" : "bg-card border border-border text-foreground hover:bg-subtle"
              )}
            >
              {action} <ArrowRight aria-hidden className="w-4 h-4" />
            </Link>
          )}
        </div>
      </Card>
    </li>
  );
}

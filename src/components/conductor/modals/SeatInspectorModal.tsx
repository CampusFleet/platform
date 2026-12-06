"use client";

import React, { useState } from "react";
import { CheckCircle2, QrCode, Phone, AlertTriangle, Users } from "lucide-react";
import { Booking, Student, Trip } from "@/lib/types";
import { QRPassScanner } from "@/components/scanner/QRPassScanner";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { Alert, Badge, Button, Sheet } from "@/components/ui";
import { linkButton } from "../crewStyles";

interface SeatInspectorModalProps {
  seatData: {
    seatCode: string;
    booking?: Booking;
    student?: Student;
    isBoarded?: boolean;
    isConfirmed?: boolean;
    isWaitlisted?: boolean;
  };
  trip: Trip;
  bookings: Booking[];
  students: Student[];
  onClose: () => void;
  onMarkAttendance: (studentId: string, status: "BOARDED") => void;
  onAssignWaitlist: (bookingId: string, seatCode: string) => Promise<void>;
  onToast: (msg: string) => void;
}

/** Seat details as a bottom sheet: who sits here and the one next action (board, or fill the free seat). */
export function SeatInspectorModal({
  seatData,
  trip,
  bookings,
  students,
  onClose,
  onMarkAttendance,
  onAssignWaitlist,
  onToast,
}: SeatInspectorModalProps) {
  const [showScanner, setShowScanner] = useState(false);
  const tripBookings = bookings.filter(b => b.tripId === trip.id);

  const booking = seatData.booking || tripBookings.find(b => b.seatNumber === seatData.seatCode || (b as any).seatCode === seatData.seatCode);
  const student = seatData.student || (booking ? (booking as any).student || students.find(s => s.id === booking.studentId || s.userId === booking.studentId) : undefined);
  const fullName = student?.fullName || (booking as any)?.fullName || (booking as any)?.student?.fullName || "Name not set";
  const studentCollegeId = student?.studentIdCode || (booking as any)?.studentIdCode || (booking as any)?.student?.studentIdCode || "";
  const photoUrl = student?.photoUrl || (booking as any)?.photoUrl || (booking as any)?.student?.photoUrl || "";
  const phone = student?.phone || (booking as any)?.phone || (booking as any)?.student?.phone;
  const waitlisted = tripBookings.filter(b => b.status === "WAITLISTED");

  const footer = booking ? (
    booking.status !== "BOARDED" ? (
      <Button
        variant="success"
        size="lg"
        block
        onClick={() => {
          if (booking.studentId) {
            onMarkAttendance(booking.studentId, "BOARDED");
          }
          onClose();
        }}
      >
        <CheckCircle2 aria-hidden className="w-5 h-5" /> Mark boarded
      </Button>
    ) : undefined
  ) : showScanner ? (
    <Button variant="secondary" size="lg" block onClick={() => setShowScanner(false)}>
      Cancel scan
    </Button>
  ) : (
    <Button size="lg" block onClick={() => setShowScanner(true)}>
      <QrCode aria-hidden className="w-5 h-5" /> Scan a pass for this seat
    </Button>
  );

  return (
    <Sheet open onClose={onClose} title={`Seat ${seatData.seatCode}`} footer={footer}>
      {booking ? (
        <div className="space-y-4">
          <div className="flex items-center gap-3 min-w-0">
            {photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={getSafePhotoUrl(photoUrl)}
                alt={`Photo of ${fullName}`}
                crossOrigin="anonymous"
                referrerPolicy="no-referrer"
                onError={e => {
                  if (photoUrl && e.currentTarget.src !== photoUrl) {
                    e.currentTarget.src = photoUrl;
                  }
                }}
                className="w-16 h-20 rounded-xl object-cover border border-border bg-subtle shrink-0"
              />
            ) : (
              <div className="w-16 h-20 rounded-xl border border-dashed border-danger bg-danger-soft text-danger flex flex-col items-center justify-center shrink-0 p-1 text-center">
                <AlertTriangle aria-hidden className="w-5 h-5" />
                <span className="text-xs font-medium mt-1 leading-tight">Check ID</span>
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-base font-semibold text-foreground truncate">{fullName}</p>
              {studentCollegeId && <p className="text-sm text-muted-foreground">ID {studentCollegeId}</p>}
              {student?.department && (
                <p className="text-sm text-muted-foreground truncate">
                  {student.department} {student.semester ? `· Sem ${student.semester}` : ""}
                </p>
              )}
            </div>
          </div>

          <dl className="rounded-xl bg-subtle p-3 space-y-2 text-sm">
            <div className="flex justify-between items-center gap-2">
              <dt className="text-muted-foreground">Status</dt>
              <dd>
                {booking.status === "BOARDED" ? (
                  <Badge tone="green"><CheckCircle2 aria-hidden className="w-3.5 h-3.5" /> Boarded</Badge>
                ) : (
                  <Badge tone="blue">Not boarded yet</Badge>
                )}
              </dd>
            </div>
            <div className="flex justify-between items-center gap-2">
              <dt className="text-muted-foreground">Ticket</dt>
              <dd className="font-mono text-foreground truncate">{booking.bookingCode || `BK-${booking.id.substring(0, 6)}`}</dd>
            </div>
          </dl>

          {phone && (
            <a href={`tel:${phone}`} className={linkButton({ variant: "secondary", block: true })}>
              <Phone aria-hidden className="w-4 h-4 text-success" /> Call {phone}
            </a>
          )}

          {booking.status === "BOARDED" && (
            <Alert tone="success" title="On board">This passenger has been checked.</Alert>
          )}
        </div>
      ) : showScanner ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Scan the student&apos;s pass to put them on seat {seatData.seatCode}.</p>
          <QRPassScanner
            trip={trip}
            bookings={bookings}
            students={students}
            onAttendanceSuccess={(name, method) => {
              onToast(`${name} boarded on seat ${seatData.seatCode} (${method}).`);
              onClose();
            }}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <Alert tone="info" title="Free seat">Nobody has this seat on this trip.</Alert>

          {waitlisted.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <Users aria-hidden className="w-4 h-4 text-warning" /> Give it to a waitlisted student
              </h3>
              {waitlisted.slice(0, 3).map(wlBooking => {
                const wlStudent = students.find(s => s.id === wlBooking.studentId || s.userId === wlBooking.studentId);
                return (
                  <Button
                    key={wlBooking.id}
                    variant="secondary"
                    block
                    className="justify-between"
                    onClick={async () => {
                      await onAssignWaitlist(wlBooking.id, seatData.seatCode);
                      onToast(`Seat ${seatData.seatCode} given to ${wlStudent?.fullName || "the student"}.`);
                      onClose();
                    }}
                  >
                    <span className="truncate">{wlStudent?.fullName || "Name not set"}</span>
                    <Badge tone="amber">WL-{wlBooking.waitlistPosition || 1}</Badge>
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}

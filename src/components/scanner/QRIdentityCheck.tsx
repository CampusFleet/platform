"use client";

import React from "react";
import { CheckCircle2, Footprints, ShieldAlert, UserX } from "lucide-react";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { Alert, Button, cn } from "@/components/ui";
import type { PendingVerification } from "./useQrPassScanner";

/**
 * Step 2 of 2 after a valid scan: the conductor compares the face with the photo on file, then boards,
 * holds the seat, or rejects. In full screen it is a bottom panel so the buttons sit under the thumb.
 */
export function QRIdentityCheck({
  pending,
  isProcessing,
  fullScreenMode,
  onConfirm,
  onHold,
  onReject,
}: {
  pending: PendingVerification;
  isProcessing: boolean;
  fullScreenMode: boolean;
  onConfirm: () => void;
  onHold: () => void;
  onReject: () => void;
}) {
  const { student, booking } = pending;
  const hasPhoto = Boolean(student.photoUrl);
  const seat =
    booking.passengerType === "STANDING_TILL_MERGE" ? "Standing (till merge stop)" : booking.seatNumber || booking.seat_number || "No seat yet";

  const card = (
    <div
      role="dialog"
      aria-modal={fullScreenMode || undefined}
      aria-labelledby="qr-identity-title"
      className={cn(
        "bg-card text-foreground border border-border space-y-4 p-4 sm:p-5 w-full",
        fullScreenMode ? "rounded-t-3xl sm:rounded-2xl max-w-lg mx-auto shadow-lg pb-[calc(env(safe-area-inset-bottom)+1rem)] max-h-[90dvh] overflow-y-auto" : "rounded-2xl shadow-sm"
      )}
    >
      <div>
        <p className="text-xs font-medium text-muted-foreground">Step 2 of 2</p>
        <h2 id="qr-identity-title" className="text-base font-semibold">Check the face against the photo</h2>
      </div>

      <div className="flex items-start gap-4 min-w-0">
        {hasPhoto ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={getSafePhotoUrl(student.photoUrl)}
            alt={`Photo on file for ${student.fullName}`}
            crossOrigin="anonymous"
            referrerPolicy="no-referrer"
            onError={(e) => {
              if (pending?.student?.photoUrl && e.currentTarget.src !== pending.student.photoUrl) {
                e.currentTarget.src = pending.student.photoUrl;
              }
            }}
            className="w-28 h-36 sm:w-32 sm:h-40 object-cover rounded-xl border border-border bg-subtle shrink-0"
          />
        ) : (
          <div className="w-28 h-36 sm:w-32 sm:h-40 rounded-xl border-2 border-dashed border-danger bg-danger-soft text-danger flex flex-col items-center justify-center p-2 text-center shrink-0">
            <ShieldAlert aria-hidden className="w-8 h-8 mb-1" />
            <span className="text-xs font-semibold">No photo on file</span>
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <p className="text-base font-semibold break-words">{student.fullName}</p>
            {student.studentIdCode && <p className="text-sm text-muted-foreground">ID {student.studentIdCode}</p>}
            {student.semester && <p className="text-sm text-muted-foreground">Sem {student.semester}</p>}
          </div>
          <dl className="grid grid-cols-1 gap-2 text-sm">
            <div className="p-2 rounded-xl bg-subtle min-w-0">
              <dt className="text-xs text-muted-foreground">Seat</dt>
              <dd className="font-semibold tabular-nums truncate">{seat}</dd>
            </div>
            <div className="p-2 rounded-xl bg-subtle min-w-0">
              <dt className="text-xs text-muted-foreground">Department</dt>
              <dd className="font-medium truncate">{student.department || "Not set"}</dd>
            </div>
          </dl>
        </div>
      </div>

      {hasPhoto ? (
        <Alert tone="info">Board only if the person in front of you matches this photo.</Alert>
      ) : (
        <Alert tone="danger" title="No photo on file">Ask for the college ID card and check the face before boarding.</Alert>
      )}

      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" size="lg" onClick={onHold} disabled={isProcessing} title="Hold the seat; the student can walk around campus without leaving a bag">
            <Footprints aria-hidden className="w-5 h-5" /> Hold seat
          </Button>
          <Button variant="secondary" size="lg" onClick={onReject} disabled={isProcessing} className="text-danger">
            <UserX aria-hidden className="w-5 h-5" /> Not a match
          </Button>
        </div>
        <Button variant="success" size="lg" block onClick={onConfirm} loading={isProcessing}>
          {!isProcessing && <CheckCircle2 aria-hidden className="w-5 h-5" />}
          {isProcessing ? "Saving" : hasPhoto ? "Matches, board" : "ID checked, board"}
        </Button>
      </div>
    </div>
  );

  if (!fullScreenMode) return card;
  return <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-black/60 sm:p-4">{card}</div>;
}

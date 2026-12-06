"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, User, XCircle } from "lucide-react";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { Badge, IconButton, cn } from "@/components/ui";
import { X } from "lucide-react";
import type { ScanResult } from "./useQrPassScanner";

const TONES = {
  APPROVED: { box: "bg-success-soft border-success/30", fg: "text-success", Icon: CheckCircle2, word: "Boarded" },
  DUPLICATE: { box: "bg-warning-soft border-warning/30", fg: "text-warning", Icon: AlertTriangle, word: "Already boarded" },
  REJECTED: { box: "bg-danger-soft border-danger/30", fg: "text-danger", Icon: XCircle, word: "Not allowed" },
  WRONG_BUS: { box: "bg-danger-soft border-danger/30", fg: "text-danger", Icon: XCircle, word: "Wrong bus" },
} as const;

/** Result of the last scan: icon + word + colour. Floats under the header in full screen. */
export function QRScanResult({ result, fullScreenMode, onDismiss }: { result: ScanResult; fullScreenMode: boolean; onDismiss: () => void }) {
  const t = TONES[result.status];
  return (
    <div
      role={result.status === "APPROVED" ? "status" : "alert"}
      className={cn(
        "p-3 rounded-2xl border text-foreground",
        t.box,
        fullScreenMode ? "absolute top-3 inset-x-3 max-w-md mx-auto z-40 shadow-sm" : ""
      )}
    >
      <div className="flex items-start gap-3 min-w-0">
        <t.Icon aria-hidden className={cn("w-6 h-6 shrink-0 mt-0.5", t.fg)} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn("text-sm font-semibold", t.fg)}>{t.word}</span>
            {result.studentName && <span className="text-sm font-semibold truncate">{result.studentName}</span>}
            {result.seatNumber && <Badge>Seat {result.seatNumber}</Badge>}
          </div>
          <p className="text-sm text-muted-foreground">{result.message}</p>

          {result.status === "DUPLICATE" && result.studentName && (
            <div className="mt-2 p-2 rounded-xl bg-card border border-border flex items-center gap-3 min-w-0">
              {result.photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={getSafePhotoUrl(result.photoUrl)}
                  alt={`Photo of ${result.studentName}, the pass owner`}
                  crossOrigin="anonymous"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    if (result?.photoUrl && e.currentTarget.src !== result.photoUrl) {
                      e.currentTarget.src = result.photoUrl;
                    }
                  }}
                  className="w-14 h-[4.5rem] object-cover rounded-lg border border-border bg-subtle shrink-0"
                />
              ) : (
                <div className="w-14 h-[4.5rem] rounded-lg border border-dashed border-border bg-subtle flex flex-col items-center justify-center shrink-0 text-muted-foreground">
                  <User aria-hidden className="w-5 h-5" />
                  <span className="text-xs mt-0.5">No photo</span>
                </div>
              )}
              <div className="min-w-0 flex-1 text-xs text-muted-foreground space-y-0.5">
                <p className="text-sm font-semibold text-foreground truncate">Pass owner: {result.studentName}</p>
                {result.department && <p className="truncate">{result.department}</p>}
                {result.boardedAt && <p className="tabular-nums">Checked in at {new Date(result.boardedAt).toLocaleTimeString()}</p>}
              </div>
            </div>
          )}

          <p className="text-xs text-muted-foreground tabular-nums">
            {[result.method && `Via ${result.method}`, result.timestamp].filter(Boolean).join(" · ")}
          </p>
        </div>
        <IconButton label="Dismiss" size="sm" icon={<X className="w-4 h-4" />} onClick={onDismiss} className="-mr-1 -mt-1" />
      </div>
    </div>
  );
}

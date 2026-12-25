"use client";
import React, { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Maximize2, Minimize2, Users } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Skeleton, cn } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TM_CAMPUS_QR_TOUR_ID, tmCampusQrTourSteps } from "@/lib/tours/transport-manager";
import { busName } from "@/lib/boarding/check-in-copy";
/**
 * /transport-manager/campus-qr (docs/BOARDING_LAYERS.md layer 4): the manager's rolling campus code
 * (GET /api/boarding/campus-token, refetched at each 2 s step end) and the live list of students who checked in
 * with it today (GET /api/transport-manager/campus-check-ins, every 5 s).
 */
interface CampusCode {
  qrPayloadString: string;
  campusName: string;
}
interface CheckIn {
  name: string;
  studentIdCode: string | null;
  busNumber: string;
  seatNumber: string | null;
  at: string;
}
const timeOf = (iso: string) => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }) : "";
};
/** "<name> · <student ID> · Bus 37 · Seat 14 · 07:41" */
export const campusCheckInRow = (c: CheckIn) =>
  [c.name, c.studentIdCode, c.busNumber ? busName(c.busNumber) : null, c.seatNumber ? `Seat ${c.seatNumber}` : null, timeOf(c.at)].filter(Boolean).join(" · ");

export function CampusQrView() {
  const [full, setFull] = useState(false);
  const [code, setCode] = useState<CampusCode | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [items, setItems] = useState<CheckIn[] | null>(null);

  // Rolling campus code: refetch at the end of each step.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let nextInMs = 1000;
      try {
        const res = await fetch("/api/boarding/campus-token", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.status === 403) {
          setRefused(data?.message || data?.error || "You can't show the campus check-in QR.");
          return;
        }
        if (data?.success && data.payload) {
          setCode({ qrPayloadString: data.payload.qrPayloadString, campusName: data.campusName || data.payload.campusName || "" });
          nextInMs = Math.max(250, Number(data.remainingInStepSec || 1) * 1000 + 50);
        }
      } catch {
        // Retry on the next tick.
      }
      if (!cancelled) timer = setTimeout(tick, nextInMs);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Live list every 5 s (old rows stay visible while refreshing).
  useEffect(() => {
    if (refused) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/transport-manager/campus-check-ins", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && data?.success) setItems(data.items || []);
      } catch {
        /* keep the last list */
      }
    };
    void load();
    const t = setInterval(load, 5000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [refused]);

  useAutoTour(TM_CAMPUS_QR_TOUR_ID, tmCampusQrTourSteps, Boolean(code));

  return (
    <div
      className={cn(
        "max-w-screen-sm mx-auto space-y-4 pb-4",
        full && "fixed inset-0 z-50 max-w-none bg-background p-4 sm:p-8 pt-[calc(env(safe-area-inset-top)+1rem)] overflow-y-auto flex flex-col items-center"
      )}
    >
      {!full && (
        <PageHeader title="Campus check-in QR" description={code?.campusName ? `${code.campusName} · New code every 2 s` : "New code every 2 s"} />
      )}
      {refused ? (
        <Alert tone="warning">{refused}</Alert>
      ) : (
        <>
          <div className={cn("flex justify-end", full && "w-full max-w-lg")}>
            <Button variant="secondary" onClick={() => setFull(!full)} data-tour="tm-campus-qr-fullscreen">
              {full ? <Minimize2 aria-hidden className="w-4 h-4" /> : <Maximize2 aria-hidden className="w-4 h-4" />}
              {full ? "Exit full screen" : "Full screen"}
            </Button>
          </div>
          {code ? (
            <Card className="w-full max-w-lg mx-auto text-center space-y-4 p-6 sm:p-8" data-tour="tm-campus-qr-code">
              <div className="space-y-1">
                <Badge tone="green" dot>
                  Live
                </Badge>
                {code.campusName && <p className="text-xl font-bold text-foreground truncate">{code.campusName}</p>}
              </div>
              {/* Black on white in every theme so phone cameras can read it. */}
              <div className="p-4 sm:p-6 bg-white rounded-2xl inline-block border border-border mx-auto">
                <QRCodeSVG
                  value={code.qrPayloadString}
                  size={260}
                  bgColor="#ffffff"
                  fgColor="#000000"
                  level="M"
                  includeMargin={false}
                  className="max-w-[calc(100vw-6rem)] h-auto"
                  role="img"
                  aria-label="Campus check-in QR"
                />
              </div>
            </Card>
          ) : (
            <Card className="w-full max-w-lg mx-auto space-y-4 p-6 sm:p-8" aria-busy="true">
              <span className="sr-only">Loading the campus code</span>
              <Skeleton className="w-[260px] max-w-full aspect-square mx-auto rounded-2xl" />
            </Card>
          )}
          {!full && (
            <section aria-labelledby="campus-checkins" className="space-y-2" data-tour="tm-campus-qr-list">
              <h2 id="campus-checkins" className="text-base font-semibold text-foreground">
                Checked in with this QR today ({items?.length ?? 0})
              </h2>
              {items === null ? (
                <Skeleton className="h-12 w-full rounded-xl" />
              ) : items.length === 0 ? (
                <EmptyState icon={<Users className="w-6 h-6" />} title="Nobody has checked in with this QR today." />
              ) : (
                <Card className="p-0 divide-y divide-border">
                  <ul aria-live="polite">
                    {items.map((c, n) => (
                      <li key={`${c.at}-${n}`} className="px-4 py-3 text-sm text-foreground min-w-0 truncate">
                        {campusCheckInRow(c)}
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

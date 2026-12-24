"use client";

import React, { useState, useEffect } from "react";
import { QRCodeCanvas, QRCodeSVG } from "qrcode.react";
import { Download, Printer, Maximize2, Minimize2, ShieldCheck, Clock } from "lucide-react";
import { Badge, Button, Card, PageHeader, Segmented, Skeleton, cn } from "@/components/ui";
import { Bus, Trip, Route } from "@/lib/types";
import { useAutoTour } from "@/components/tour/TourProvider";
import { CONDUCTOR_BUS_QR_TOUR_ID, conductorBusQrTourSteps } from "@/lib/tours/conductor";
import { guideHref } from "@/lib/guides/guide-href";
// Rolling tokens are minted server-side only (/api/boarding/rolling-token).
// Never import rolling-bus-crypto here: it would ship the HMAC secret to the browser.
interface RollingQrState {
  qrPayloadString: string;
  timestampSec: number;
  stepSeconds: number;
  token: string;
}

interface BusQrTabProps {
  activeTrip: Trip;
  bus?: Bus;
  route?: Route;
}

export function BusQrTab({ activeTrip, bus, route }: BusQrTabProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeView, setActiveView] = useState<"LIVE_ROLLING" | "DOOR_POSTER" | "SEAT_SHEET">("LIVE_ROLLING");
  const [rollingData, setRollingData] = useState<RollingQrState | null>(null);

  // Live rolling ticker: fetch a server-minted token, then refetch at the next step boundary.
  useEffect(() => {
    if (!bus || activeView !== "LIVE_ROLLING") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      let nextInMs = 1000;
      try {
        const res = await fetch(
          `/api/boarding/rolling-token?busId=${encodeURIComponent(String(bus.id))}&busNumber=${encodeURIComponent(String(bus.busNumber))}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (!cancelled && data?.success && data.payload) {
          setRollingData({
            qrPayloadString: data.payload.qrPayloadString,
            timestampSec: data.payload.timestampSec,
            stepSeconds: data.payload.stepSeconds,
            token: data.payload.token,
          });
          nextInMs = Math.max(250, Number(data.remainingInStepSec || 1) * 1000 + 50);
        }
      } catch {
        // Retry on the next tick
      }
      if (!cancelled) timer = setTimeout(tick, nextInMs);
    };

    tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [bus, activeView]);

  useAutoTour(CONDUCTOR_BUS_QR_TOUR_ID, conductorBusQrTourSteps, Boolean(bus && rollingData));
  if (!bus) return null;

  const handleDownload = () => {
    const canvas = document.getElementById("main-bus-qr") as HTMLCanvasElement;
    if (canvas) {
      const pngUrl = canvas.toDataURL("image/png").replace("image/png", "image/octet-stream");
      const downloadLink = document.createElement("a");
      downloadLink.href = pngUrl;
      downloadLink.download = `Bus_${bus.busNumber}_Door_QR.png`;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      document.body.removeChild(downloadLink);
    }
  };

  const handlePrint = () => {
    if (typeof window !== "undefined") {
      window.print();
    }
  };

  const staticQrPayload = JSON.stringify({
    type: "BUS_QR",
    busId: bus.id,
    busNumber: bus.busNumber,
    registrationNo: bus.registrationNo,
  });

  const views = [
    { value: "LIVE_ROLLING" as const, label: "Live screen" },
    { value: "DOOR_POSTER" as const, label: "Door poster" },
    { value: "SEAT_SHEET" as const, label: `Seat QRs (${bus.capacity})` },
  ];

  return (
    <div
      className={cn(
        "space-y-4",
        isFullscreen && "fixed inset-0 z-50 bg-background p-4 sm:p-8 pt-[calc(env(safe-area-inset-top)+1rem)] overflow-y-auto flex flex-col items-center"
      )}
    >
      {/* Controls (hidden when printing) */}
      <div className={cn("space-y-3 print:hidden", isFullscreen && "w-full max-w-4xl")}>
        {!isFullscreen && (
          <PageHeader title="Bus door QR" description="Students scan this to check in." info={{ text: "Students scan this code with their phone camera to check in, so no card is needed.", href: guideHref("conductor") }} />
        )}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0" data-tour="conductor-busqr-views">
            <Segmented label="QR view" value={activeView} onChange={setActiveView} options={views} />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {activeView === "LIVE_ROLLING" ? (
              <Button variant="secondary" onClick={() => setIsFullscreen(!isFullscreen)} data-tour="conductor-busqr-fullscreen">
                {isFullscreen ? <Minimize2 aria-hidden className="w-4 h-4" /> : <Maximize2 aria-hidden className="w-4 h-4" />}
                {isFullscreen ? "Exit full screen" : "Full screen"}
              </Button>
            ) : (
              <>
                <Button variant="secondary" onClick={handlePrint}>
                  <Printer aria-hidden className="w-4 h-4" /> Print
                </Button>
                {activeView === "DOOR_POSTER" && (
                  <Button onClick={handleDownload}>
                    <Download aria-hidden className="w-4 h-4" /> Download PNG
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* ── VIEW 1: LIVE ROLLING CODE (kiosk / screen at the door) ── */}
      {activeView === "LIVE_ROLLING" ? (
        rollingData ? (
          <Card className="max-w-lg w-full mx-auto text-center space-y-5 p-6 sm:p-8" data-tour="conductor-busqr-code">
            <div className="space-y-1">
              <Badge tone="green" dot>Live</Badge>
              <p className="text-2xl font-bold tabular-nums text-foreground">Bus {bus.busNumber}</p>
              <p className="text-sm text-muted-foreground">
                {[bus.registrationNo, route?.name].filter(Boolean).join(" · ")}
              </p>
            </div>

            {/* QR stays black on white in every theme so phone cameras can read it. */}
            <div className="p-4 sm:p-6 bg-white rounded-2xl inline-block border border-border mx-auto relative">
              <QRCodeSVG
                value={rollingData.qrPayloadString}
                size={260}
                bgColor="#ffffff"
                fgColor="#000000"
                level="M"
                includeMargin={false}
                className="max-w-[calc(100vw-6rem)] h-auto"
                aria-label={`Check-in code for Bus ${bus.busNumber}`}
                role="img"
              />
              <div aria-hidden className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="w-12 h-12 rounded-xl bg-black text-white flex items-center justify-center font-bold text-xs border-2 border-white">
                  CF
                </div>
              </div>
            </div>

            <div className="space-y-2 text-sm text-muted-foreground">
              <p className="flex items-center justify-center gap-1.5">
                <Clock aria-hidden className="w-4 h-4" /> New code every {rollingData.stepSeconds} s, so screenshots do not work.
              </p>
              <p className="flex items-center justify-center gap-1.5">
                <ShieldCheck aria-hidden className="w-4 h-4 text-success" /> Point the phone camera straight at this screen.
              </p>
              <p className="text-xs font-mono truncate">Code {rollingData.token}</p>
            </div>
          </Card>
        ) : (
          <Card className="max-w-lg w-full mx-auto space-y-4 p-6 sm:p-8" aria-busy="true">
            <span className="sr-only">Loading the live code</span>
            <Skeleton className="h-6 w-32 mx-auto" />
            <Skeleton className="w-[260px] max-w-full aspect-square mx-auto rounded-2xl" />
            <Skeleton className="h-4 w-56 max-w-full mx-auto" />
          </Card>
        )
      ) : activeView === "DOOR_POSTER" ? (
        /* ── VIEW 2: PRINTABLE DOOR POSTER (A4). Paper colours on purpose: it is printed. ── */
        <div className="flex flex-col items-center">
          <div
            id="printable-bus-poster"
            className="bg-white text-black rounded-2xl p-6 sm:p-10 shadow-sm max-w-xl w-full border-2 border-black text-center print:border-none print:shadow-none print:p-0 print:max-w-none print:w-full"
          >
            <div className="border-b-2 border-black pb-4 mb-6">
              <p className="text-xs font-semibold text-neutral-700 mb-1">CampusFleet · Door check-in (backup)</p>
              <h2 className="text-3xl sm:text-4xl font-bold">Bus {bus.busNumber}</h2>
              <p className="inline-block mt-2 font-mono font-semibold text-xs px-3 py-1 rounded-lg bg-black text-white">
                Reg. {bus.registrationNo}
              </p>
              {route?.name && <p className="text-sm font-medium text-neutral-700 mt-2">Route: {route.name}</p>}
            </div>

            <div className="p-4 bg-white rounded-2xl inline-block border-2 border-neutral-200 mx-auto mb-6">
              <QRCodeCanvas
                id="main-bus-qr"
                value={staticQrPayload}
                size={280}
                bgColor="#f8fafc"
                fgColor="#000000"
                level="H"
                includeMargin={true}
                className="max-w-[calc(100vw-6rem)] h-auto"
              />
            </div>

            <div className="bg-neutral-100 rounded-xl p-4 text-left text-sm space-y-2 border border-neutral-200">
              <p className="font-semibold flex items-center gap-1.5">
                <ShieldCheck aria-hidden className="w-4 h-4" /> How to board
              </p>
              <ol className="space-y-1.5 text-neutral-800">
                {[
                  <>Open the <strong>CampusFleet</strong> app on your phone.</>,
                  <>Point your camera at this QR code.</>,
                  <>Your attendance is saved and your seat shows <strong>Boarded</strong>.</>,
                ].map((step, n) => (
                  <li key={n} className="flex items-start gap-2">
                    <span aria-hidden className="w-6 h-6 rounded-full bg-black text-white font-semibold text-xs flex items-center justify-center shrink-0">{n + 1}</span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      ) : (
        /* ── VIEW 3: SEAT QR STICKERS ── */
        <Card className="space-y-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">Seat QR stickers</h2>
            <p className="text-sm text-muted-foreground">Backup codes for the depot team to print and stick on each seat back.</p>
          </div>

          <ul className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {Array.from({ length: bus.capacity }, (_, i) => i + 1).map(seatNum => (
              <li key={seatNum} className="p-3 rounded-xl border border-border bg-subtle flex flex-col items-center text-center">
                <p className="text-xs font-semibold text-foreground mb-2">Seat {seatNum}</p>
                <div className="bg-white p-2 rounded-lg">
                  <QRCodeSVG
                    value={JSON.stringify({
                      type: "SEAT_QR",
                      busId: bus.id,
                      seatId: seatNum,
                      busNumber: bus.busNumber,
                    })}
                    size={88}
                    bgColor="#ffffff"
                    fgColor="#000000"
                    level="H"
                    role="img"
                    aria-label={`Seat ${seatNum} code`}
                  />
                </div>
                <p className="text-xs text-muted-foreground mt-2 truncate max-w-full">Bus {bus.busNumber}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

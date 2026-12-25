"use client";
import React, { useState, useEffect } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Maximize2, Minimize2, ShieldCheck } from "lucide-react";
import { Alert, Badge, Button, Card, PageHeader, Skeleton, cn } from "@/components/ui";
import { Bus, Trip, Route } from "@/lib/types";
import { useAutoTour } from "@/components/tour/TourProvider";
import { CONDUCTOR_BUS_QR_TOUR_ID, conductorBusQrTourSteps } from "@/lib/tours/conductor";
import { busName } from "@/lib/boarding/check-in-copy";
/**
 * Conductor's live check-in QR (docs/BOARDING_LAYERS.md layer 3). The server mints a new code every 2 s
 * (/api/boarding/rolling-token, crew of this bus today only); students of this bus redeem it from their scanner.
 * Never import rolling-codes here: it would ship the key to the browser.
 */
interface LiveCode {
  qrPayloadString: string;
  stepSeconds: number;
}
interface BusQrTabProps {
  activeTrip: Trip;
  bus?: Bus;
  route?: Route;
}

export function BusQrTab({ bus, route }: BusQrTabProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [code, setCode] = useState<LiveCode | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const busId = bus?.id;

  // Fetch a server-minted code, then refetch at the next step boundary. A 403 (not crew today) stops the loop.
  useEffect(() => {
    if (busId == null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let nextInMs = 1000;
      try {
        const res = await fetch(`/api/boarding/rolling-token?busId=${encodeURIComponent(String(busId))}`, { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.status === 403 || res.status === 404) {
          setRefused(data?.message || data?.error || "You can't show this bus's check-in QR.");
          setCode(null);
          return;
        }
        if (data?.success && data.payload) {
          setRefused(null);
          setCode({ qrPayloadString: data.payload.qrPayloadString, stepSeconds: data.payload.stepSeconds });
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
  }, [busId]);

  useAutoTour(CONDUCTOR_BUS_QR_TOUR_ID, conductorBusQrTourSteps, Boolean(bus && code));
  if (!bus) return null;
  const name = busName(bus.busNumber);

  return (
    <div
      className={cn(
        "space-y-4",
        isFullscreen && "fixed inset-0 z-50 bg-background p-4 sm:p-8 pt-[calc(env(safe-area-inset-top)+1rem)] overflow-y-auto flex flex-col items-center"
      )}
    >
      <div className={cn("space-y-3", isFullscreen && "w-full max-w-lg")}>
        {!isFullscreen && (
          <PageHeader title="Live check-in QR" description={`Students of ${name} scan this if GPS or Face ID does not work. New code every 2 s.`} />
        )}
        {!refused && (
          <div className="flex justify-end">
            <Button variant="secondary" onClick={() => setIsFullscreen(!isFullscreen)} data-tour="conductor-busqr-fullscreen">
              {isFullscreen ? <Minimize2 aria-hidden className="w-4 h-4" /> : <Maximize2 aria-hidden className="w-4 h-4" />}
              {isFullscreen ? "Exit full screen" : "Full screen"}
            </Button>
          </div>
        )}
      </div>
      {refused ? (
        <Alert tone="warning">{refused}</Alert>
      ) : code ? (
        <Card className="max-w-lg w-full mx-auto text-center space-y-5 p-6 sm:p-8" data-tour="conductor-busqr-code">
          <div className="space-y-1">
            <Badge tone="green" dot>
              Live
            </Badge>
            <p className="text-2xl font-bold tabular-nums text-foreground">{name}</p>
            {route?.name && <p className="text-sm text-muted-foreground truncate">{route.name}</p>}
          </div>
          {/* QR stays black on white in every theme so phone cameras can read it. */}
          <div className="p-4 sm:p-6 bg-white rounded-2xl inline-block border border-border mx-auto">
            <QRCodeSVG
              value={code.qrPayloadString}
              size={260}
              bgColor="#ffffff"
              fgColor="#000000"
              level="M"
              includeMargin={false}
              className="max-w-[calc(100vw-6rem)] h-auto"
              aria-label={`Check-in QR for ${name}`}
              role="img"
            />
          </div>
          <p className="flex items-center justify-center gap-1.5 text-sm text-muted-foreground" data-tour="conductor-busqr-note">
            <ShieldCheck aria-hidden className="w-4 h-4 text-success shrink-0" /> Only students booked on {name} today can use it.
          </p>
        </Card>
      ) : (
        <Card className="max-w-lg w-full mx-auto space-y-4 p-6 sm:p-8" aria-busy="true">
          <span className="sr-only">Loading the live code</span>
          <Skeleton className="h-6 w-32 mx-auto" />
          <Skeleton className="w-[260px] max-w-full aspect-square mx-auto rounded-2xl" />
          <Skeleton className="h-4 w-56 max-w-full mx-auto" />
        </Card>
      )}
    </div>
  );
}

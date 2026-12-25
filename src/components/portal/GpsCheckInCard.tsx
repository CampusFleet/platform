"use client";
import React, { useCallback, useState } from "react";
import { MapPin } from "lucide-react";
import { Alert, Button, Card } from "@/components/ui";
import { boardedHeadline, checkInMessage, type CheckInErrorCode } from "@/lib/boarding/check-in-copy";
/**
 * GPS check-in (layer 1 of docs/BOARDING_LAYERS.md): reads the phone's position (high accuracy) and sends it to
 * POST /api/students/gps-check-in, which compares it with the bus's live GPS. Copy is the spec's exact text.
 */
type Result =
  | { kind: "ok"; headline: string; shiftName: string | null }
  | { kind: "error"; message: string };

function readPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(Object.assign(new Error("unavailable"), { code: 2 }));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 });
  });
}

export function GpsCheckInCard({ onBoarded }: { onBoarded?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const check = useCallback(async () => {
    setBusy(true);
    setResult(null);
    try {
      let pos: GeolocationPosition;
      try {
        pos = await readPosition();
      } catch (e) {
        // 1 = permission denied; 2/3 = no fix or timed out (accuracy too poor to use).
        const code: CheckInErrorCode = (e as GeolocationPositionError)?.code === 1 ? "LOCATION_NEEDED" : "LOW_ACCURACY";
        setResult({ kind: "error", message: checkInMessage(code) });
        return;
      }
      const res = await fetch("/api/students/gps-check-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracyM: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
          mocked: false,
          source: "web",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setResult({
          kind: "ok",
          headline: boardedHeadline({ busNumber: data.busNumber, seatNumber: data.seatNumber, alreadyBoarded: data.alreadyBoarded }),
          shiftName: data.shiftName ?? null,
        });
        onBoarded?.();
      } else {
        setResult({ kind: "error", message: data?.message || data?.error || checkInMessage("FAILED") });
      }
    } catch {
      setResult({ kind: "error", message: checkInMessage("FAILED") });
    } finally {
      setBusy(false);
    }
  }, [onBoarded]);

  return (
    <Card data-tour="student-board-gps" className="space-y-3">
      <div className="flex items-start gap-3">
        <div aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950/40 text-primary flex items-center justify-center">
          <MapPin className="w-6 h-6" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-foreground">Mark me on the bus</h2>
          <p className="text-sm text-muted-foreground mt-0.5">Stand at your bus. We check your phone&apos;s location against your bus&apos;s live GPS.</p>
        </div>
      </div>
      <Button size="lg" block loading={busy} onClick={check} data-tour="student-board-gps-button">
        {busy ? "Checking your location…" : "Mark me on the bus"}
      </Button>
      <div aria-live="polite">
        {result?.kind === "ok" && (
          <Alert tone="success" title={result.headline}>
            {result.shiftName}
          </Alert>
        )}
        {result?.kind === "error" && <Alert tone="danger">{result.message}</Alert>}
      </div>
    </Card>
  );
}

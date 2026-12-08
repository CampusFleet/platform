"use client";

import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, ScanFace, XCircle } from "lucide-react";
import { Alert, Button, Card } from "@/components/ui";

type Phase = "idle" | "countdown" | "scanning" | "done" | "failed";
interface Done {
  busNumber: number | null;
  seatNumber: string | null;
  alreadyBoarded: boolean;
}

/**
 * "Scan my face on the bus": the student stands on the marked spot under the bus camera and presses the button;
 * the server takes the picture through the bus recorder and matches only this student. Shown only when Face ID
 * boarding is on (the server re-checks everything: trip in progress, camera, location, consent).
 */
export function BusFaceScan() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [count, setCount] = useState(3);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<{ text: string; retry: boolean } | null>(null);
  const [fails, setFails] = useState(0);
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  const position = () =>
    new Promise<{ latitude?: number; longitude?: number }>((resolve) => {
      if (!navigator.geolocation) return resolve({});
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
        () => resolve({}),
        { enableHighAccuracy: true, timeout: 5000, maximumAge: 30_000 }
      );
    });

  const scan = async () => {
    setPhase("scanning");
    const loc = await position();
    try {
      const r = await fetch("/api/students/bus-face-scan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(loc) });
      const d = await r.json().catch(() => ({}));
      if (d.success) {
        setDone({ busNumber: d.busNumber ?? null, seatNumber: d.seatNumber ?? null, alreadyBoarded: Boolean(d.alreadyBoarded) });
        setPhase("done");
        return;
      }
      setFails((n) => n + 1);
      setError({ text: d.error || "Could not scan. Try again.", retry: d.retry !== false });
    } catch {
      setFails((n) => n + 1);
      setError({ text: "No connection. Try again.", retry: true });
    }
    setPhase("failed");
  };

  const start = () => {
    setError(null);
    setCount(3);
    setPhase("countdown");
    let n = 3;
    timer.current = window.setInterval(() => {
      n -= 1;
      setCount(n);
      if (n <= 0) {
        if (timer.current) clearInterval(timer.current);
        void scan();
      }
    }, 1000);
  };

  if (phase === "done" && done) {
    return (
      <Card className="space-y-2" role="status">
        <div className="flex items-center gap-3">
          <CheckCircle2 aria-hidden className="w-8 h-8 text-success shrink-0" />
          <div className="min-w-0">
            <p className="text-base font-semibold text-foreground">{done.alreadyBoarded ? "You are already on board" : "You are on board"}</p>
            <p className="text-sm text-muted-foreground">
              {done.busNumber != null ? `Bus ${done.busNumber}` : "Your bus"} · {done.seatNumber ? `Seat ${done.seatNumber}` : "Seat not set"}
            </p>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card className="space-y-3" data-tour="student-bus-face-scan">
      <div className="flex items-start gap-3">
        <span aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center">
          <ScanFace className="w-6 h-6" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">Scan my face on the bus</h2>
          <p className="text-sm text-muted-foreground">Stand on the marked spot, look up at the bus camera, then press the button.</p>
        </div>
      </div>

      {phase === "countdown" && (
        <p aria-live="assertive" className="text-center text-4xl font-bold tabular-nums text-foreground">
          {count}
        </p>
      )}
      {phase === "scanning" && (
        <p aria-live="polite" className="text-center text-sm font-medium text-foreground">
          Taking the picture and checking… keep looking at the camera.
        </p>
      )}
      {phase === "failed" && error && (
        <Alert tone={error.retry ? "warning" : "danger"}>
          <span className="inline-flex items-start gap-1.5">
            <XCircle aria-hidden className="w-4 h-4 shrink-0 mt-0.5" /> {error.text}
          </span>
        </Alert>
      )}
      {fails >= 3 && <p className="text-sm text-muted-foreground">Still not working? Use one of the other ways to board below, or ask the conductor.</p>}

      {(phase === "idle" || (phase === "failed" && error?.retry)) && (
        <Button block size="lg" onClick={start} data-tour="student-bus-face-scan-button">
          <ScanFace aria-hidden className="w-5 h-5" /> {phase === "failed" ? "Try again" : "I'm in front of the camera"}
        </Button>
      )}
      {(phase === "countdown" || phase === "scanning") && (
        <Button block size="lg" loading disabled>
          {phase === "countdown" ? "Get ready" : "Checking"}
        </Button>
      )}
    </Card>
  );
}

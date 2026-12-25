"use client";

import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, RotateCcw, ScanFace } from "lucide-react";
import { Alert, Button, Card, cn } from "@/components/ui";

type Phase = "idle" | "scanning" | "done" | "failed";
interface Done {
  busNumber: number | null;
  seatNumber: string | null;
  alreadyBoarded: boolean;
}

/** Error codes where trying again cannot help (no booking now, bus not in the Face ID pilot, no face camera, Face ID not set up). */
const FINAL_CODES = new Set(["NO_TRIP", "NOT_PILOT", "NO_CAMERA", "NOT_ENROLLED"]);
/** Whether "Try again" is shown after an error (exported for tests). */
export const canRetry = (code: string | undefined, retry: boolean | undefined) => !(code && FINAL_CODES.has(code)) && retry !== false;

const STEPS = ["Stand on the mark", "Look up at the camera", "Hold still"];

/**
 * "Scan my face on the bus": the student stands on the marked spot under the bus camera and presses the button;
 * the server takes the picture through the bus recorder and matches only this student. Shown only when Face ID
 * boarding is on. Starts location warm-up on mount and wakes the camera immediately on tap (no 3 s pre-stall).
 */
export function BusFaceScan() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<{ text: string; retry: boolean } | null>(null);
  const [fails, setFails] = useState(0);
  const cachedLoc = useRef<{ latitude: number; longitude: number; at: number } | null>(null);
  const mounted = useRef(true);

  const readPosition = (timeout: number) =>
    new Promise<{ latitude?: number; longitude?: number }>((resolve) => {
      if (!navigator.geolocation) return resolve({});
      navigator.geolocation.getCurrentPosition(
        (p) => {
          cachedLoc.current = { latitude: p.coords.latitude, longitude: p.coords.longitude, at: Date.now() };
          resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude });
        },
        () => resolve({}),
        { enableHighAccuracy: true, timeout, maximumAge: 30_000 }
      );
    });

  useEffect(() => {
    mounted.current = true;
    // Warm up GPS silently in the background so tapping the button hits a fresh cached coordinate instantly.
    void readPosition(4000);
    return () => {
      mounted.current = false;
    };
  }, []);

  const start = async () => {
    setError(null);
    setPhase("scanning");
    const fresh = cachedLoc.current && Date.now() - cachedLoc.current.at < 30_000
      ? { latitude: cachedLoc.current.latitude, longitude: cachedLoc.current.longitude }
      : await readPosition(3000);
    if (!mounted.current) return;
    try {
      const r = await fetch("/api/students/bus-face-scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(fresh),
      });
      const d = await r.json().catch(() => ({}));
      if (!mounted.current) return;
      if (d.success) {
        setDone({ busNumber: d.busNumber ?? null, seatNumber: d.seatNumber ?? null, alreadyBoarded: Boolean(d.alreadyBoarded) });
        setPhase("done");
        return;
      }
      setFails((n) => n + 1);
      setError({ text: d.error || "Could not scan. Try again.", retry: canRetry(d.code, d.retry) });
    } catch {
      if (!mounted.current) return;
      setFails((n) => n + 1);
      setError({ text: "No connection. Try again.", retry: true });
    }
    setPhase("failed");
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

  const active = phase === "scanning";
  return (
    <Card className="space-y-4" data-tour="student-bus-face-scan">
      <div className="flex items-start gap-3">
        <span aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center">
          <ScanFace className="w-6 h-6" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">Scan my face on the bus</h2>
          <p className="text-sm text-muted-foreground">The bus camera checks it is you. Works while your bus is on.</p>
        </div>
      </div>

      {/* Focus ring: shows the camera is looking for a face. No live video (bus data and other riders' privacy). */}
      <div className="flex flex-col items-center gap-3 py-2">
        <div className="relative w-44 h-44 max-w-[60vw] max-h-[60vw]" aria-hidden>
          <svg viewBox="0 0 200 200" className="absolute inset-0 w-full h-full">
            <circle cx="100" cy="100" r="92" className="fill-none stroke-border" strokeWidth="6" />
            <circle
              cx="100"
              cy="100"
              r="92"
              className={cn(
                "fill-none stroke-primary origin-center",
                active ? "motion-safe:animate-spin" : "motion-safe:animate-[spin_6s_linear_infinite]",
                phase === "failed" && "stroke-warning"
              )}
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={active ? "140 438" : "80 498"}
              style={{ transformBox: "fill-box", animationDuration: active ? "1.2s" : undefined }}
            />
            {/* Face outline */}
            <g className="fill-none stroke-muted-foreground" strokeWidth="4" strokeLinecap="round">
              <ellipse cx="100" cy="98" rx="40" ry="50" />
              <circle cx="84" cy="90" r="2.5" className="fill-muted-foreground" />
              <circle cx="116" cy="90" r="2.5" className="fill-muted-foreground" />
              <path d="M86 118 q14 10 28 0" />
            </g>
          </svg>
        </div>
        {phase === "scanning" ? (
          <p aria-live="polite" className="text-sm font-semibold text-foreground motion-safe:animate-pulse">
            Checking… look straight at the camera.
          </p>
        ) : (
          <ol className="flex flex-wrap justify-center gap-2 text-sm">
            {STEPS.map((s, i) => (
              <li key={s} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-subtle text-foreground">
                <span className="w-5 h-5 rounded-full bg-primary text-primary-foreground text-xs font-bold flex items-center justify-center">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
        )}
      </div>

      {phase === "failed" && error && <Alert tone={error.retry ? "warning" : "danger"}>{error.text}</Alert>}
      {fails >= 3 && <p className="text-sm text-muted-foreground">Still not working? Show your bus pass to the conductor.</p>}

      {(phase === "idle" || (phase === "failed" && error?.retry)) && (
        <Button block size="lg" onClick={start} data-tour="student-bus-face-scan-button">
          {phase === "failed" ? <RotateCcw aria-hidden className="w-5 h-5" /> : <ScanFace aria-hidden className="w-5 h-5" />}
          {phase === "failed" ? "Try again" : "I'm in front of the camera"}
        </Button>
      )}
      {phase === "failed" && !error?.retry && (
        <Button block variant="secondary" onClick={() => { setError(null); setPhase("idle"); }}>
          OK
        </Button>
      )}
      {active && (
        <Button block size="lg" loading disabled>
          Checking
        </Button>
      )}
    </Card>
  );
}

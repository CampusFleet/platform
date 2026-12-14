"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { ScanFace, Camera, CameraOff, SwitchCamera, CheckCircle2, ShieldAlert } from "lucide-react";
import { useAttendancePolicy } from "@/lib/attendance";
import { getFaceLandmarker } from "@/lib/face-landmarker-loader";
import { boxFromLandmarks, cropFaceJpeg, SteadyFaceTrigger, type FaceBox } from "@/lib/gate/phone-capture";
import { Alert, Badge, Button, Card, IconButton, Stat, cn } from "@/components/ui";
import { playGateSound, gateHaptic, type GateSound } from "./gateCameraFeedback";
import { GateEventFeed, type GateStreamEvent } from "./GateEventFeed";
import { GateCameraStandby } from "./GateCameraStandby";
import { useAutoTour } from "@/components/tour/TourProvider";
import { DRIVER_CABIN_CAMERA_TOUR_ID, driverCabinCameraTourSteps } from "@/lib/tours/driver";

interface DriverGateCameraConsoleProps {
  busId: number;
  busNumber?: string;
  tripId?: string | null;
  capacity?: number;
  currentStopName?: string;
  /** null when the phone has no GPS fix (never a made-up position). */
  latitude: number | null;
  longitude: number | null;
  /** Live speed from driver GPS (used by single-camera CABIN state machine). */
  speedKmh?: number | null;
  /** Live onboard headcount from the trip manifest. */
  onboardCount?: number;
  /** Callback when a capture decision lands so DriverConsole can refresh duty/alerts. */
  onGateDecision?: () => void;
}


export function DriverGateCameraConsole({
  busId,
  busNumber = "",
  tripId,
  capacity = 0,
  currentStopName = "",
  latitude,
  longitude,
  speedKmh = null,
  onboardCount,
  onGateDecision,
}: DriverGateCameraConsoleProps) {
  const [cabinExiting, setCabinExiting] = useState<boolean>(false);
  const [isCameraActive, setIsCameraActive] = useState<boolean>(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("user");
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [occupancyCount, setOccupancyCount] = useState<number>(onboardCount ?? 0);
  const [recentEvents, setRecentEvents] = useState<GateStreamEvent[]>([]);
  const [activeAlert, setActiveAlert] = useState<{
    type: "SUCCESS" | "INTRUDER";
    title: string;
    subtitle: string;
  } | null>(null);

  const { mode: policyMode, rules: policyRules } = useAttendancePolicy();
  const [isDiagnosticOverride, setIsDiagnosticOverride] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Audio + haptic alerts (gateCameraFeedback.ts)
  const playSound = useCallback((type: GateSound) => playGateSound(type), []);

  const triggerHaptic = useCallback((type: "success" | "alert" = "success") => gateHaptic(type), []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setIsCameraActive(false);
  }, []);

  const startCamera = useCallback(async (facing: "environment" | "user" = facingMode) => {
    try {
      stopCamera();

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });

      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute("playsinline", "true");
        await videoRef.current.play();
        setIsCameraActive(true);
      }
    } catch (err) {
      console.warn("Driver gate camera access error:", err);
      setIsCameraActive(false);
      const name = (err as { name?: string })?.name;
      setLastError(
        typeof window !== "undefined" && !window.isSecureContext
          ? "The camera needs a secure (https) connection."
          : name === "NotAllowedError"
            ? "Camera permission is blocked. Allow the camera for this site in your browser settings, then tap Start camera again."
            : name === "NotFoundError" || name === "OverconstrainedError"
              ? "No usable camera was found on this phone."
              : "The camera could not start. Close other apps using it and try again."
      );
    }
  }, [facingMode, stopCamera]);

  useEffect(() => {
    // Listen for Transport Manager intercept orders
    let alertChannel: BroadcastChannel | null = null;
    try {
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        alertChannel = new BroadcastChannel("campusfleet_driver_alerts");
        alertChannel.onmessage = (event) => {
          if (
            event?.data?.type === "SECURITY_INTERCEPT_ORDER" &&
            Number(event.data.busId) === Number(busId)
          ) {
            playSound("INTRUDER");
            triggerHaptic("alert");
            setActiveAlert({
              type: "INTRUDER",
              title: "Transport office: check this passenger's ID",
              subtitle: event.data.message || "The transport manager asked for a manual ticket check.",
            });
          }
        };
      }
    } catch (e) {
      // fallback
    }

    return () => {
      stopCamera();
      if (alertChannel) alertChannel.close();
    };
  }, [busId, playSound, stopCamera]);

  // Keep live occupancy synced with manifest prop + SSE gate events (including external MDVR hardware)
  useEffect(() => {
    if (typeof onboardCount === "number") setOccupancyCount(onboardCount);
  }, [onboardCount]);

  useEffect(() => {
    let active = true;
    const loadOccupancy = async () => {
      try {
        const res = await fetch(`/api/gate/occupancy?busId=${busId}`, { cache: "no-store" });
        if (!res.ok || !active) return;
        const d = await res.json();
        if (typeof d.onboard === "number") {
          setOccupancyCount(typeof onboardCount === "number" ? Math.max(onboardCount, d.onboard) : d.onboard);
        }
      } catch {}
    };
    void loadOccupancy();
    let source: EventSource | null = null;
    if (typeof window !== "undefined" && "EventSource" in window) {
      source = new EventSource(`/api/ops/stream?busId=${busId}`);
      source.addEventListener("GATE", () => {
        void loadOccupancy();
        onGateDecision?.();
      });
    }
    return () => {
      active = false;
      source?.close();
    };
  }, [busId, onboardCount, onGateDecision]);

  const toggleCameraFacing = async () => {
    const nextFacing = facingMode === "environment" ? "user" : "environment";
    setFacingMode(nextFacing);
    if (isCameraActive) {
      await startCamera(nextFacing);
    }
  };

  // ── Hybrid capture: the phone only finds + crops the face; the server templates, matches and decides ──
  const landmarkerRef = useRef<any>(null);
  const triggerRef = useRef(new SteadyFaceTrigger());
  const inFlightRef = useRef(false);
  const [autoScan, setAutoScan] = useState(true);
  const [lastError, setLastError] = useState<string | null>(null);

  const pollDecision = async (captureId: string) => {
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, i === 0 ? 600 : 1000));
      const res = await fetch(`/api/gate/captures/${captureId}`, { cache: "no-store" });
      if (!res.ok) continue;
      const d = await res.json();
      if (d.status === "DECIDED" || d.status === "REJECTED") return d;
    }
    return null;
  };

  const showDecision = (d: any) => {
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const known = Boolean(d?.student);
    const outcome: string = d?.outcome || "PENDING";
    if (outcome === "DUPLICATE" || outcome === "LOW_QUALITY") return; // silent: already counted / unusable frame
    const ok = ["BOARDED", "ALIGHTED", "ROAMING", "PRESENCE"].includes(outcome);
    if (outcome !== "PRESENCE") {
      playSound(ok ? (outcome === "ALIGHTED" ? "ALIGHTED" : "BOARDED") : "INTRUDER");
      triggerHaptic(ok ? "success" : "alert");
    }
    if (outcome === "BOARDED") setOccupancyCount((p) => (capacity > 0 ? Math.min(capacity, p + 1) : p + 1));
    if (outcome === "ALIGHTED") setOccupancyCount((p) => Math.max(0, p - 1));
    onGateDecision?.();
    const titles: Record<string, string> = {
      BOARDED: `${d.student?.name} got on`,
      PRESENCE: `${d.student?.name} is on board`,
      ALIGHTED: `${d.student?.name} got off`,
      ROAMING: `${d.student?.name} stepped out before departure`,
      WRONG_BUS: `${d.student?.name} is booked on another bus`,
      UNAUTHORIZED: "Unregistered person on the bus",
      UNKNOWN_DEBOARDER: "Unregistered person left the bus",
      INTRUDER_LEFT: "Flagged person left the bus",
      SPOOF_REJECTED: "Photo or screen held up to the camera",
      UNKNOWN_LEFT_AT_START: "Unregistered person left at start stop",
    };
    setActiveAlert({
      type: ok || outcome === "INTRUDER_LEFT" ? "SUCCESS" : "INTRUDER",
      title: titles[outcome] || "Gate event recorded",
      subtitle: known
        ? [d.student.studentIdCode, `${d.confidence ?? "–"}% match`, currentStopName].filter(Boolean).join(" · ")
        : `${currentStopName ? `${currentStopName} · ` : ""}reported to the transport manager`,
    });
    setRecentEvents((prev) => [
      {
        id: d?.id || String(Date.now()),
        gateType: "GATE_CABIN",
        outcome,
        studentName: d?.student?.name || "Unregistered person",
        studentIdCode: d?.student?.studentIdCode || "UNKNOWN",
        isAuthorized: ok,
        confidence: d?.confidence ?? 0,
        stopName: currentStopName || undefined,
        timestamp: now,
      },
      ...prev.slice(0, 14),
    ]);
  };

  const submitCapture = useCallback(
    async (box: FaceBox | null) => {
      const video = videoRef.current;
      if (!video || inFlightRef.current) return;
      const image = cropFaceJpeg(video, box);
      if (!image) return;
      inFlightRef.current = true;
      setIsScanning(true);
      setLastError(null);
      try {
        const res = await fetch(`/api/gate/cabin${tripId ? `?tripId=${encodeURIComponent(tripId)}` : ""}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            busId,
            captures: [
              {
                idempotencyKey: `ph-${crypto.randomUUID()}`,
                door: "CABIN",
                capturedAt: new Date().toISOString(),
                latitude: Number.isFinite(latitude) ? latitude : null,
                longitude: Number.isFinite(longitude) ? longitude : null,
                ...(cabinExiting ? { motionHint: "EXITING" as const } : {}),
                ...(typeof speedKmh === "number" ? { speedKmh } : {}),
                image,
              },
            ],
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Capture upload failed");
        const accepted = data.accepted?.[0];
        if (!accepted) throw new Error(data.rejected?.[0]?.error || "Capture rejected");
        const decision = await pollDecision(accepted.captureId);
        if (decision) showDecision(decision);
        else setLastError("Still checking. The result will show in the manifest when the server finishes.");
      } catch (err: any) {
        setLastError(err?.message || "Scan failed");
      } finally {
        inFlightRef.current = false;
        setIsScanning(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busId, cabinExiting, latitude, longitude, speedKmh, currentStopName, capacity, tripId]
  );

  // Automatic scanning: detect a steady, large-enough face, then capture once per person (cooldown).
  useEffect(() => {
    if (!isCameraActive || !autoScan) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    (async () => {
      landmarkerRef.current = landmarkerRef.current || (await getFaceLandmarker());
      if (!landmarkerRef.current && !stopped) {
        setLastError("Automatic face detection could not load on this phone. Use the manual scan button for each passenger.");
      }
    })();
    const tick = () => {
      if (stopped) return;
      const video = videoRef.current;
      const lm = landmarkerRef.current;
      if (video && lm && video.readyState >= 2 && !inFlightRef.current) {
        try {
          const res = lm.detectForVideo(video, performance.now());
          const box = boxFromLandmarks(res?.faceLandmarks?.[0] || [], video.videoWidth, video.videoHeight);
          if (triggerRef.current.update(box, video.videoWidth)) void submitCapture(box);
        } catch {
          // transient detector error — try next tick
        }
      }
      timer = setTimeout(tick, 250);
    };
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [isCameraActive, autoScan, submitCapture]);

  // Crew-confirmed manual scan (e.g. passenger cannot face the camera steadily)
  const handleTriggerGateScan = async () => {
    setActiveAlert(null);
    const video = videoRef.current;
    let box: FaceBox | null = null;
    try {
      const lm = landmarkerRef.current || (await getFaceLandmarker());
      landmarkerRef.current = lm;
      if (video && lm) box = boxFromLandmarks(lm.detectForVideo(video, performance.now())?.faceLandmarks?.[0] || [], video.videoWidth, video.videoHeight);
    } catch {}
    await submitCapture(box);
  };

  const occupancyPercent = capacity > 0 ? Math.min(100, Math.round((occupancyCount / capacity) * 100)) : 0;

  // Cabin camera tour: first time the camera is on (so it never cuts into the console tour on page load),
  // or right away when replayed from "How it works" (?tour=).
  const [tourReplay, setTourReplay] = useState(false);
  useEffect(() => {
    setTourReplay(new URLSearchParams(window.location.search).get("tour") === DRIVER_CABIN_CAMERA_TOUR_ID);
  }, []);
  const cameraConsoleShown = policyRules.isDriverGateCameraActive || isDiagnosticOverride;
  useAutoTour(DRIVER_CABIN_CAMERA_TOUR_ID, driverCabinCameraTourSteps, cameraConsoleShown && (isCameraActive || tourReplay));

  // Power-Saving Hardware Standby when attendance policy does not require live gate cameras
  if (!policyRules.isDriverGateCameraActive && !isDiagnosticOverride) {
    return (
      <GateCameraStandby
        modeLabel={policyRules.modeLabel}
        reason={policyRules.driverCameraStandbyReason}
        onTest={() => setIsDiagnosticOverride(true)}
      />
    );
  }

  const load =
    occupancyPercent > 90 ? { tone: "red" as const, label: "Full" } : occupancyPercent > 70 ? { tone: "amber" as const, label: "Busy" } : { tone: "green" as const, label: "Normal" };

  return (
    <Card className="space-y-4" data-tour="driver-cabin-camera">
      {/* ── HEADER & HEADCOUNT ── */}
      <div className="flex items-start gap-3 min-w-0">
        <div aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center">
          <ScanFace className="w-6 h-6" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-foreground">Cabin camera</h2>
          <p className="text-sm text-muted-foreground">Marks students on and off the bus by face.</p>
        </div>
        {isCameraActive ? <Badge tone="green" dot>Camera on</Badge> : <Badge>Camera off</Badge>}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Stat label="On board" value={<>{occupancyCount}<span className="text-sm font-medium text-muted-foreground"> / {capacity}</span></>} />
        <Stat label="Load" value={<span className="text-base">{capacity > 0 ? `${occupancyPercent}%` : "Not set"}</span>} hint={capacity > 0 ? load.label : "Bus capacity not set"} />
      </div>

      {lastError && <Alert tone="warning">{lastError}</Alert>}

      {/* ── CAMERA VIEW ── */}
      <div className="relative aspect-[4/3] bg-black rounded-2xl overflow-hidden border border-border flex items-center justify-center">
        <video ref={videoRef} className="w-full h-full object-cover select-none pointer-events-none" playsInline muted />
        <canvas ref={canvasRef} className="hidden" />

        {!isCameraActive && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 text-center p-6 gap-3 z-10 text-white">
            <CameraOff aria-hidden className="w-8 h-8 opacity-70" />
            <p className="text-sm max-w-xs opacity-90">Faces are scanned automatically when someone stands in front of the camera.</p>
          </div>
        )}

        {isCameraActive && (
          <div className="absolute inset-4 pointer-events-none flex flex-col justify-between z-10">
            <div className="flex justify-between items-start gap-2">
              <span className="px-2.5 py-1 rounded-lg text-xs font-medium bg-black/70 text-white">
                {cabinExiting ? "Getting off" : "Getting on"} · {autoScan ? "Auto" : "Manual"}
              </span>
              {typeof latitude !== "number" && <span className="px-2.5 py-1 rounded-lg text-xs font-medium bg-black/70 text-white">No GPS</span>}
            </div>
            <div aria-hidden className="self-center w-40 h-48 max-h-[60%] border-2 border-dashed border-white/60 rounded-2xl" />
            <div className="text-center min-h-6">
              {currentStopName && (
                <span className="text-xs font-medium text-white bg-black/70 px-3 py-1 rounded-lg">Stop: {currentStopName}</span>
              )}
            </div>
          </div>
        )}

        {activeAlert && (
          <div
            role={activeAlert.type === "SUCCESS" ? "status" : "alert"}
            className={cn(
              "absolute bottom-3 inset-x-3 p-3 rounded-xl flex items-center gap-3 z-20 border shadow-sm",
              activeAlert.type === "SUCCESS" ? "bg-success-soft border-success/30" : "bg-danger-soft border-danger/30"
            )}
          >
            {activeAlert.type === "SUCCESS" ? (
              <CheckCircle2 aria-hidden className="w-6 h-6 text-success shrink-0" />
            ) : (
              <ShieldAlert aria-hidden className="w-6 h-6 text-danger shrink-0" />
            )}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-foreground truncate">{activeAlert.title}</p>
              <p className="text-xs text-muted-foreground truncate">{activeAlert.subtitle}</p>
            </div>
          </div>
        )}
      </div>

      {/* ── CONTROLS: one big action, small toggles under it ── */}
      {!isCameraActive ? (
        <Button size="lg" block onClick={() => startCamera()} data-tour="driver-camera-action">
          <Camera aria-hidden className="w-5 h-5" /> Start camera
        </Button>
      ) : (
        <Button variant={cabinExiting ? "primary" : "success"} size="lg" block loading={isScanning} onClick={handleTriggerGateScan} data-tour="driver-camera-action">
          {!isScanning && <ScanFace aria-hidden className="w-5 h-5" />}
          {isScanning ? "Checking face" : cabinExiting ? "Scan now (getting off)" : "Scan now"}
        </Button>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" className="flex-1" aria-pressed={cabinExiting} data-tour="driver-camera-direction" onClick={() => setCabinExiting((v) => !v)} title="Turn on when scanning a passenger who is getting off">
          {cabinExiting ? "Getting off" : "Getting on"}
        </Button>
        <Button variant="secondary" className="flex-1" aria-pressed={autoScan} data-tour="driver-camera-auto" onClick={() => setAutoScan((v) => !v)} title="Scan automatically when a face is steady in front of the camera">
          {autoScan ? "Auto scan on" : "Auto scan off"}
        </Button>
        <IconButton label="Switch front / back camera" variant="secondary" icon={<SwitchCamera className="w-5 h-5" />} onClick={toggleCameraFacing} />
        {isCameraActive && (
          <IconButton label="Turn camera off" variant="secondary" icon={<CameraOff className="w-5 h-5" />} onClick={() => stopCamera()} />
        )}
      </div>

      <GateEventFeed events={recentEvents} busNumber={busNumber} />
    </Card>
  );
}

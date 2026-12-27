"use client";
import React, { useState, useEffect, useRef, useCallback } from "react";
import jsQR from "jsqr";
import { Camera, CameraOff, QrCode, CheckCircle2, XCircle, RefreshCw } from "lucide-react";
import { Button, LinkButton } from "@/components/ui";
import { boardedHeadline, checkInMessage, classifyScan } from "@/lib/boarding/check-in-copy";
/**
 * Student scanner for live check-in QRs: the conductor's phone, the transport manager's campus QR or the ESP32
 * bus door screen (docs/BOARDING_LAYERS.md). Sends { code } (+ location only when already allowed) to
 * POST /api/students/board-self-service and shows the server's message. Retired static codes (door posters,
 * seat stickers, bus numbers) are answered here without a request.
 */
const TITLE = "Scan a check-in QR";
const HINT = "Scan the live QR on the conductor's or transport manager's phone, or on the bus door screen.";

/** Location only if the student already allowed it (never a new permission prompt while scanning). */
async function locationIfAllowed(): Promise<{ latitude: number; longitude: number; accuracyM: number | null } | null> {
  try {
    if (typeof navigator === "undefined" || !navigator.geolocation || !navigator.permissions?.query) return null;
    const p = await navigator.permissions.query({ name: "geolocation" as PermissionName });
    if (p.state !== "granted") return null;
    const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 5000, maximumAge: 15_000 })
    );
    return { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracyM: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null };
  } catch {
    return null;
  }
}

export function StudentSelfScanner({
  onSuccess,
  fullScreenMode = false,
  doneHref = "/portal/qr",
}: {
  onSuccess?: () => void;
  fullScreenMode?: boolean;
  doneHref?: string;
}) {
  const [isActive, setIsActive] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ headline: string; shiftName: string | null } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestRef = useRef<number>();
  // The frame loop reads this ref, not the isActive state (a scheduled frame keeps the state of its first render).
  const activeRef = useRef(false);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (requestRef.current) cancelAnimationFrame(requestRef.current);
    activeRef.current = false;
    setIsActive(false);
  }, []);

  const processQrCode = useCallback(
    async (rawCode: string) => {
      setIsProcessing(true);
      stopCamera();
      try {
        const kind = classifyScan(rawCode);
        if (kind !== "rolling") {
          setErrorMsg(checkInMessage(kind === "retired" ? "RETIRED_CODE" : "INVALID_CODE"));
          return;
        }
        const location = await locationIfAllowed();
        const res = await fetch("/api/students/board-self-service", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: rawCode.trim(), ...(location ?? {}) }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success) {
          setErrorMsg(data?.message || data?.error || checkInMessage("FAILED"));
          return;
        }
        setSuccess({
          headline: boardedHeadline({ busNumber: data.busNumber, seatNumber: data.seatNumber, alreadyBoarded: data.alreadyBoarded }),
          shiftName: data.shiftName ?? null,
        });
        onSuccess?.();
      } catch {
        setErrorMsg(checkInMessage("FAILED"));
      } finally {
        setIsProcessing(false);
      }
    },
    [onSuccess, stopCamera]
  );

  const scanTick = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!activeRef.current || !video || !canvas) return;
    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
      if (code?.data) {
        void processQrCode(code.data);
        return;
      }
    }
    if (activeRef.current) requestRef.current = requestAnimationFrame(scanTick);
  }, [processQrCode]);

  const startCamera = useCallback(async () => {
    setErrorMsg(null);
    setSuccess(null);
    setIsActive(true);
    activeRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute("playsinline", "true");
        await videoRef.current.play();
        requestRef.current = requestAnimationFrame(scanTick);
      }
    } catch {
      setErrorMsg("The camera is blocked or not available. Allow camera access for this site, then try again.");
      setIsActive(false);
      activeRef.current = false;
    }
  }, [scanTick]);

  useEffect(() => {
    void startCamera();
    return () => stopCamera();
    // Start once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const panel = fullScreenMode ? "absolute z-10 inset-x-4 max-w-sm mx-auto" : "w-full max-w-sm";
  return (
    <div
      className={
        fullScreenMode
          ? "relative w-full h-full bg-black flex flex-col items-center justify-center text-center overflow-hidden"
          : "bg-card text-foreground rounded-2xl p-4 sm:p-5 border border-border shadow-sm flex flex-col items-center text-center gap-4 w-full"
      }
    >
      {!fullScreenMode && (
        <div className="space-y-1">
          <h2 className="text-base font-semibold flex items-center justify-center gap-2">
            <QrCode aria-hidden className="w-5 h-5 text-primary" /> {TITLE}
          </h2>
          <p className="text-sm text-muted-foreground max-w-sm">{HINT}</p>
        </div>
      )}
      {success ? (
        <div role="status" className={`${panel} p-6 rounded-2xl bg-card text-foreground border border-success/30 flex flex-col items-center gap-3 shadow-sm`}>
          <CheckCircle2 aria-hidden className="w-12 h-12 text-success" />
          <p className="text-base font-semibold">{success.headline}</p>
          {success.shiftName && <p className="text-sm text-muted-foreground">{success.shiftName}</p>}
          <LinkButton href={doneHref} size="lg" block>
            Done
          </LinkButton>
        </div>
      ) : errorMsg ? (
        <div role="alert" className={`${panel} p-6 rounded-2xl bg-card text-foreground border border-danger/30 flex flex-col items-center gap-3 shadow-sm`}>
          <XCircle aria-hidden className="w-12 h-12 text-danger" />
          <p className="text-base font-semibold">Check-in failed</p>
          <p className="text-sm text-muted-foreground">{errorMsg}</p>
          <Button size="lg" block onClick={() => void startCamera()}>
            Scan again
          </Button>
        </div>
      ) : isProcessing ? (
        <div role="status" aria-busy="true" className={`${panel} p-6 rounded-2xl bg-card text-foreground border border-border flex flex-col items-center gap-3 shadow-sm`}>
          <RefreshCw aria-hidden className="w-10 h-10 animate-spin text-primary" />
          <p className="text-base font-semibold">Checking the code…</p>
        </div>
      ) : (
        <div className={fullScreenMode ? "absolute inset-0 w-full h-full bg-black z-0" : "relative w-full aspect-[4/3] bg-black rounded-2xl overflow-hidden border border-border"}>
          <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
          <canvas ref={canvasRef} className="hidden" />
          {!isActive && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 p-6 gap-4 z-10 text-white">
              <CameraOff aria-hidden className="w-10 h-10 opacity-70" />
              <Button size="lg" onClick={() => void startCamera()}>
                <Camera aria-hidden className="w-5 h-5" /> Start camera
              </Button>
            </div>
          )}
          {isActive && <div aria-hidden className={`absolute pointer-events-none border-2 border-white/70 rounded-2xl z-10 ${fullScreenMode ? "inset-10" : "inset-0 m-6"}`} />}
        </div>
      )}
      {fullScreenMode && (
        <>
          <div className="absolute top-[calc(env(safe-area-inset-top)+1.25rem)] left-0 w-full flex justify-center z-20 pl-20 pr-6">
            <h2 className="flex items-center gap-2 text-white bg-black/70 px-4 py-2 rounded-xl text-sm font-semibold min-w-0">
              <QrCode aria-hidden className="w-4 h-4 shrink-0" /> <span className="truncate">{TITLE}</span>
            </h2>
          </div>
          {!success && !errorMsg && (
            <div className="absolute bottom-[calc(env(safe-area-inset-bottom)+2rem)] left-0 w-full flex justify-center z-20 px-6">
              <p className="text-sm text-white bg-black/70 px-4 py-2 rounded-xl max-w-sm">{HINT}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

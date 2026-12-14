"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import jsQR from "jsqr";
import { Camera, CameraOff, QrCode, MapPin, CheckCircle2, XCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui";

export function StudentSelfScanner({ onSuccess, fullScreenMode = false }: { onSuccess: () => void, fullScreenMode?: boolean }) {
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [isActive, setIsActive] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestRef = useRef<number>();
  // The frame loop reads this ref, not the isActive state (a scheduled frame keeps the state of its first render).
  const activeRef = useRef(false);

  const startCamera = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsActive(true);
    activeRef.current = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" }
      });
      setHasPermission(true);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute("playsinline", "true");
        await videoRef.current.play();
        requestRef.current = requestAnimationFrame(scanTick);
      }
    } catch (err) {
      console.warn("Camera auto-start error:", err);
      setHasPermission(false);
      setErrorMsg("The camera is blocked or not available. Allow camera access for this site, then try again.");
      setIsActive(false);
      activeRef.current = false;
    }
  };

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (requestRef.current) {
      cancelAnimationFrame(requestRef.current);
    }
    activeRef.current = false;
    setIsActive(false);
  }, []);

  // Automatically start camera on mount for immediate scanning
  useEffect(() => {
    startCamera();
    return () => {
      stopCamera();
    };
  }, []);

  const processQrCode = async (rawCode: string) => {
    setIsProcessing(true);
    stopCamera();
    
    try {
      let busId: string = "";
      let seatId: string | undefined = undefined;
      let isRollingQr = false;
      let rollingPayload: string | undefined = undefined;
      let rollingToken: string | undefined = undefined;

      const trimmed = rawCode.trim();

      // Case 1: Dynamic Rolling Bus URI (ESP32 Display): cf://b/{busId}?t={timeBlock}&k={token}
      if (trimmed.toLowerCase().startsWith("cf://b/")) {
        try {
          const normalized = "http://cf.local/" + trimmed.slice(trimmed.indexOf("b/"));
          const url = new URL(normalized);
          const pathParts = url.pathname.split("/").filter(Boolean);
          busId = pathParts[1] || "";
          rollingToken = url.searchParams.get("k") || "";
          rollingPayload = trimmed;
          isRollingQr = true;
        } catch {
          throw new Error("This QR code could not be read. Scan the code on the bus screen.");
        }
      } 
      // Case 2: JSON formatted payload
      else if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
        try {
          const json = JSON.parse(trimmed);
          busId = String(json.busId || json.b || json.bus_id || json.bus || "");
          seatId = json.seatId || json.seat || undefined;
          if (json.type === "ROLLING_BUS_QR" || json.token || json.k) {
            isRollingQr = true;
            rollingToken = json.token || json.k;
            rollingPayload = trimmed;
          }
        } catch {
          throw new Error("This QR code could not be read. Point the camera at the bus screen.");
        }
      }
      // Case 3: URL containing busId parameter (e.g. https://.../portal?busId=42)
      else if (trimmed.includes("busId=") || trimmed.includes("bus_id=")) {
        try {
          const url = new URL(trimmed);
          busId = url.searchParams.get("busId") || url.searchParams.get("bus_id") || "";
        } catch {
          const match = trimmed.match(/busId=([a-zA-Z0-9]+)/i);
          busId = match ? match[1] : "";
        }
      }
      // Case 4: Plain text bus identifier (e.g. "42", "Bus 42", "BUS-42")
      else if (/^(bus[\s\-_]*)?\d+$/i.test(trimmed)) {
        const digits = trimmed.match(/\d+/);
        busId = digits ? digits[0] : trimmed;
      } else {
        throw new Error("This is not a bus QR code. Scan the code on the bus screen or door.");
      }

      if (!busId) {
        throw new Error("Could not find the bus in this QR code. Try again.");
      }

      // 1. Graceful Geolocation Retrieval (Fast 4s timeout so indoor metal buses never stall)
      let lat: number | undefined = undefined;
      let lng: number | undefined = undefined;

      try {
        if (navigator.geolocation) {
          const position = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: false,
              timeout: 4000,
              maximumAge: 30000,
            });
          });
          lat = position.coords.latitude;
          lng = position.coords.longitude;
        }
      } catch (geoErr) {
        console.warn("GPS lookup timeout or denied:", geoErr);
      }

      // 3. Directly call self-service boarding attendance API
      const res = await fetch("/api/students/board-self-service", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          busId,
          seatId,
          latitude: lat,
          longitude: lng,
          rollingPayload,
          rollingToken,
        })
      });

      const data = await res.json();
      
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Could not check you in. Try again.");
      }

      // 4. Attendance Marked Successfully!
      setSuccessMsg(
        data.message || (
          isRollingQr
            ? "You are checked in and your seat is confirmed."
            : `You are checked in${data.busNumber ? ` on Bus ${data.busNumber}` : ""}. Welcome aboard.`
        )
      );

      setTimeout(() => {
        onSuccess();
      }, 1500);

    } catch (err: any) {
      setErrorMsg(err.message || "Could not check you in. Try again.");
    } finally {
      setIsProcessing(false);
    }
  };

  const scanTick = () => {
    if (!activeRef.current || !videoRef.current || !canvasRef.current) return;
    
    if (videoRef.current.readyState === videoRef.current.HAVE_ENOUGH_DATA) {
      const canvas = canvasRef.current;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      canvas.width = videoRef.current.videoWidth;
      canvas.height = videoRef.current.videoHeight;
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: "dontInvert"
      });

      if (code && code.data) {
        processQrCode(code.data);
        return; // Stop ticking once a code is picked up
      }
    }
    
    if (activeRef.current) {
      requestRef.current = requestAnimationFrame(scanTick);
    }
  };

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
            <QrCode aria-hidden className="w-5 h-5 text-primary" /> Check in on the bus
          </h2>
          <p className="text-sm text-muted-foreground max-w-sm">Point your camera at the QR code on the bus screen or door.</p>
        </div>
      )}

      {successMsg ? (
        <div role="status" className={`${panel} p-6 rounded-2xl bg-card text-foreground border border-success/30 flex flex-col items-center gap-3 shadow-sm`}>
          <CheckCircle2 aria-hidden className="w-12 h-12 text-success" />
          <p className="text-base font-semibold">You are checked in</p>
          <p className="text-sm text-muted-foreground">{successMsg}</p>
          <p className="text-xs text-muted-foreground">Taking you back to your pass…</p>
        </div>
      ) : errorMsg ? (
        <div role="alert" className={`${panel} p-6 rounded-2xl bg-card text-foreground border border-danger/30 flex flex-col items-center gap-3 shadow-sm`}>
          <XCircle aria-hidden className="w-12 h-12 text-danger" />
          <p className="text-base font-semibold">Check-in failed</p>
          <p className="text-sm text-muted-foreground">{errorMsg}</p>
          <Button size="lg" block onClick={() => { setErrorMsg(null); startCamera(); }}>
            Scan again
          </Button>
        </div>
      ) : isProcessing ? (
        <div role="status" aria-busy="true" className={`${panel} p-6 rounded-2xl bg-card text-foreground border border-border flex flex-col items-center gap-3 shadow-sm`}>
          <RefreshCw aria-hidden className="w-10 h-10 animate-spin text-primary" />
          <p className="text-base font-semibold">Checking the code…</p>
          <p className="text-sm text-muted-foreground">This takes a few seconds.</p>
        </div>
      ) : (
        <div className={fullScreenMode ? "absolute inset-0 w-full h-full bg-black z-0" : "relative w-full aspect-[4/3] bg-black rounded-2xl overflow-hidden border border-border"}>
          <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
          <canvas ref={canvasRef} className="hidden" />

          {!isActive && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 p-6 gap-4 z-10 text-white">
              <CameraOff aria-hidden className="w-10 h-10 opacity-70" />
              <Button size="lg" onClick={startCamera}>
                <Camera aria-hidden className="w-5 h-5" /> Start camera
              </Button>
            </div>
          )}

          {isActive && (
            <div aria-hidden className={`absolute pointer-events-none border-2 border-white/70 rounded-2xl z-10 ${fullScreenMode ? "inset-10" : "inset-0 m-6"}`} />
          )}

          {fullScreenMode && (
            <div className="absolute top-[calc(env(safe-area-inset-top)+1.5rem)] left-0 w-full flex justify-center z-20 px-6">
              <h2 className="flex items-center gap-2 text-white bg-black/70 px-4 py-2 rounded-xl text-sm font-semibold">
                <QrCode aria-hidden className="w-4 h-4" /> Scan the bus QR to check in
              </h2>
            </div>
          )}
        </div>
      )}

      {fullScreenMode && (
        <div className="absolute bottom-[calc(env(safe-area-inset-bottom)+2rem)] left-0 w-full flex justify-center z-20 px-6">
          <p className="flex items-center gap-2 text-sm text-white bg-black/70 px-4 py-2 rounded-xl">
            <MapPin aria-hidden className="w-4 h-4" /> Point the camera at the screen on the bus
          </p>
        </div>
      )}
    </div>
  );
}

"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import jsQR from "jsqr";

export const CAMERA_BLOCKED_TEXT = "The camera is blocked or not available. Allow camera access for this site, then try again.";

/**
 * Back camera + jsQR frame loop for reading one QR code (the same loop as StudentSelfScanner, without its
 * check-in request). `onCode` gets the first code seen; the camera stops then, `start()` scans the next one.
 * Attach `videoRef` to a muted, playsInline <video> and `canvasRef` to a hidden <canvas>.
 */
export function useQrCamera(onCode: (code: string) => void) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameRef = useRef<number | null>(null);
  // The frame loop reads this ref, not state (a scheduled frame keeps the state of its first render).
  const activeRef = useRef(false);
  // Bumped by every start and stop: a camera that arrives after a newer start or a stop is closed at once.
  const generation = useRef(0);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stop = useCallback(() => {
    generation.current += 1;
    activeRef.current = false;
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setActive(false);
  }, []);

  const tick = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!activeRef.current || !video || !canvas) return;
    if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
        if (code?.data) {
          stop();
          onCodeRef.current(code.data);
          return;
        }
      }
    }
    frameRef.current = requestAnimationFrame(tick);
  }, [stop]);

  const start = useCallback(async () => {
    if (activeRef.current) return;
    setError(null);
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError(CAMERA_BLOCKED_TEXT);
      return;
    }
    const mine = ++generation.current;
    activeRef.current = true;
    setActive(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } } });
      if (mine !== generation.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        stop();
        return;
      }
      video.srcObject = stream;
      video.setAttribute("playsinline", "true");
      await video.play().catch(() => {});
      if (mine === generation.current) frameRef.current = requestAnimationFrame(tick);
    } catch {
      if (mine !== generation.current) return;
      stop();
      setError(CAMERA_BLOCKED_TEXT);
    }
  }, [stop, tick]);

  useEffect(() => stop, [stop]);

  return { videoRef, canvasRef, active, error, start, stop };
}

"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Camera, ScanLine, Usb } from "lucide-react";
import { Alert, Button, Sheet } from "@/components/ui";
import { useQrCamera } from "@/components/scanner/useQrCamera";
import { SETUP_STEP_LABEL, checkDisplayOverUsb } from "@/lib/bus-display/shared/setup-flow";
import { createDisplaySetupApi } from "./api";
import { BoardLog, useBoardLog } from "./BoardLog";
import { busLabel, checkOutcome, setupFailureText, type CheckOutcome } from "@/components/engineer/bus-displays/display-status";
import { NO_BOARD_CHOSEN_TEXT, NO_WEB_SERIAL_TEXT, chooseBoard, useWebSerialSupport } from "./web-serial";

/** Camera view that reads one QR code from the door screen (useQrCamera: the scanner's camera loop). */
function ScreenScanner({ onCode }: { onCode: (code: string) => void }) {
  const cam = useQrCamera(onCode);
  const { start } = cam;
  useEffect(() => {
    void start();
  }, [start]);
  return (
    <div className="space-y-2">
      <div className="relative w-full aspect-[4/3] max-h-[50dvh] bg-black rounded-2xl overflow-hidden border border-border">
        <video ref={cam.videoRef} className="w-full h-full object-cover" playsInline muted aria-label="Camera picture" />
        <canvas ref={cam.canvasRef} className="hidden" />
        {cam.active ? (
          <div aria-hidden className="absolute inset-0 m-6 border-2 border-white/70 rounded-2xl pointer-events-none" />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-black/90 p-4">
            <Button onClick={() => void cam.start()}>
              <Camera aria-hidden className="w-4 h-4" /> Start camera
            </Button>
          </div>
        )}
      </div>
      {cam.error ? <Alert tone="danger">{cam.error}</Alert> : <p className="text-xs text-muted-foreground">Hold the camera 20–40 cm from the door screen.</p>}
    </div>
  );
}

/**
 * "Check display" from the list: read the display's code over USB (checkDisplayOverUsb) or scan its screen with the
 * camera, then POST /api/developer/devices/bus-displays/check. The server measures the clock; nothing marks attendance.
 * Mount it only while open. `onClose(changed)`: changed = a check reached the server, so the list reloads.
 */
export function DisplayCheckSheet({ target, onClose }: { target: { busId: number; busNumber: number }; onClose: (changed: boolean) => void }) {
  const serial = useWebSerialSupport();
  const api = useMemo(() => createDisplaySetupApi(), []);
  const log = useBoardLog();
  const [mode, setMode] = useState<"usb" | "camera" | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [outcome, setOutcome] = useState<CheckOutcome | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const changed = useRef(false);
  const busyRef = useRef(false);
  const bus = busLabel(target.busNumber);

  const checkOverUsb = async () => {
    if (busyRef.current) return;
    setMode("usb");
    setScanning(false);
    setOutcome(null);
    setHint(null);
    let port;
    try {
      port = await chooseBoard();
    } catch (e) {
      setHint(e instanceof Error ? e.message : NO_BOARD_CHOSEN_TEXT);
      return;
    }
    if (!port) {
      setHint(NO_BOARD_CHOSEN_TEXT);
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await checkDisplayOverUsb({ port, api, onLog: log.add });
      changed.current = true;
      setOutcome(checkOutcome(r, target.busNumber));
    } catch (e) {
      setOutcome({ ok: false, text: setupFailureText(e) });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const scanScreen = () => {
    if (busyRef.current) return;
    setMode("camera");
    setOutcome(null);
    setHint(null);
    setScanning(true);
  };

  const onCode = async (code: string) => {
    setScanning(false);
    busyRef.current = true;
    setBusy(true);
    try {
      const r = await api.check({ code: code.trim(), source: "camera" });
      changed.current = true;
      setOutcome(checkOutcome(r, target.busNumber));
    } catch (e) {
      setOutcome({ ok: false, text: e instanceof Error && e.message ? e.message : "Could not check the display." });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={() => onClose(changed.current)} title={`Check ${bus}'s door display`} className="sm:max-w-lg">
      <div className="space-y-4 min-w-0">
        <p className="text-sm text-muted-foreground">Read the display&apos;s code over USB, or scan its screen with this device&apos;s camera.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button variant="secondary" onClick={() => void checkOverUsb()} disabled={serial === false || busy} loading={busy && mode === "usb"}>
            <Usb aria-hidden className="w-4 h-4" /> Check over USB
          </Button>
          <Button variant="secondary" onClick={scanScreen} disabled={busy || scanning} loading={busy && mode === "camera"}>
            <ScanLine aria-hidden className="w-4 h-4" /> Scan the screen
          </Button>
        </div>
        {serial === false && <p className="text-xs text-muted-foreground">{NO_WEB_SERIAL_TEXT}</p>}
        {hint && (
          <p role="status" className="text-sm text-muted-foreground">
            {hint}
          </p>
        )}
        {scanning && <ScreenScanner onCode={(code) => void onCode(code)} />}
        {busy && (
          <p role="status" className="text-sm text-muted-foreground">
            {SETUP_STEP_LABEL.check}…
          </p>
        )}
        {outcome && (
          <Alert tone={outcome.ok ? "success" : "danger"} title={outcome.text}>
            {outcome.note}
          </Alert>
        )}
        {mode === "usb" && (busy || outcome) && <BoardLog lines={log.lines} />}
      </div>
    </Sheet>
  );
}

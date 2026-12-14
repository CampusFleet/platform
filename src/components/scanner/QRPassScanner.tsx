"use client";

import React from "react";
import { useStaffPassColour } from "@/lib/boarding/use-pass-colour";
import { ColourCheckNote, passColourStyle } from "@/components/scanner/PassColourMatch";
import Link from "next/link";
import { ArrowLeft, Camera, CameraOff, QrCode, RefreshCw, UserCheck, Volume2, VolumeX } from "lucide-react";
import { store } from "@/lib/client-store";
import { Booking, Student, Trip } from "@/lib/types";
import { Alert, Button, Field, IconButton, Input, Segmented, cn } from "@/components/ui";
import { useQrPassScanner } from "./useQrPassScanner";
import { QRIdentityCheck } from "./QRIdentityCheck";
import { QRScanResult } from "./QRScanResult";
import { QRBoardingQueue } from "./QRBoardingQueue";

interface QRPassScannerProps {
  /** The crew's trip. Omit for the manager scanner: the server boards the student on their own booking today. */
  trip?: Trip | null;
  bookings: Booking[];
  students: Student[];
  onAttendanceSuccess: (studentName: string, method: string) => void;
  fullScreenMode?: boolean;
  backHref?: string;
  /** Optional bar rendered under the full-screen header (e.g. the conductor's departure alarm). */
  headerSlot?: React.ReactNode;
}

const ICON_BTN_LINK =
  "inline-flex items-center justify-center w-11 h-11 rounded-xl text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0";

/**
 * Conductor pass scanner: camera QR scan or typed code → server check → face check → board.
 * Logic lives in useQrPassScanner.ts; this file and the QR* parts only render it.
 * Full screen (conductor scanner page): scanner first, queue at the bottom, the face check opens
 * as a bottom panel so its buttons are in thumb reach.
 * Without a trip (manager scanner) there is no "Not checked in" list and no seat hold, and the face check
 * also shows the student's bus today and fee status.
 */
export function QRPassScanner({
  trip,
  bookings,
  students,
  onAttendanceSuccess,
  fullScreenMode = false,
  backHref = "/conductor",
  headerSlot,
}: QRPassScannerProps) {
  // Same colour as every student's bus pass this second (quick look check before scanning).
  const passColour = useStaffPassColour();
  const {
    activeTab,
    setActiveTab,
    isCameraActive,
    cameraFacing,
    cameraError,
    manualInput,
    setManualInput,
    soundEnabled,
    setSoundEnabled,
    isProcessing,
    pendingVerification,
    lastResult,
    setLastResult,
    videoRef,
    canvasRef,
    pendingBookings,
    verifyPassCode,
    handleConfirmBoarding,
    handleConfirmRoaming,
    handleRejectMismatch,
    startCamera,
    stopCamera,
    toggleCameraFacing,
    handleManualSubmit,
  } = useQrPassScanner({ trip, bookings, students, onAttendanceSuccess });

  const busLabel = (() => {
    const bus = store.getBuses().find(b => b.id === trip?.busId);
    const shift = store.getShifts().find(s => s.id === trip?.shiftId);
    const label = bus?.busNumber ? `Bus ${bus.busNumber}` : (trip?.busId ? `Bus ${trip.busId}` : "Vehicle");
    const shiftLabel = shift?.name || (trip?.tripCode?.includes("-") ? trip.tripCode.split("-").slice(0, 2).join("-") : trip?.tripCode || "Live Scanner");
    return `${label} • ${shiftLabel}`;
  })();
  const departure = (() => {
    const shift = store.getShifts().find(s => s.id === trip?.shiftId);
    return shift?.startTime ? `Departs ${shift.startTime}` : "";
  })();

  const soundButton = (
    <IconButton
      label={soundEnabled ? "Mute chimes" : "Turn chimes on"}
      aria-pressed={soundEnabled}
      variant="ghost"
      icon={soundEnabled ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
      onClick={() => setSoundEnabled(!soundEnabled)}
    />
  );

  const modeTabs = (
    <Segmented<"CAMERA" | "MANUAL">
      label="How to check the pass"
      value={activeTab}
      onChange={(v) => {
        if (v === "CAMERA") {
          setActiveTab("CAMERA");
          setLastResult(null);
        } else {
          setActiveTab("MANUAL");
          stopCamera();
          setLastResult(null);
        }
      }}
      options={[
        { value: "CAMERA", label: <span className="inline-flex items-center gap-1.5"><Camera aria-hidden className="w-4 h-4" /> Camera</span> },
        { value: "MANUAL", label: <span className="inline-flex items-center gap-1.5"><UserCheck aria-hidden className="w-4 h-4" /> Type code</span> },
      ]}
    />
  );

  return (
    <div
      className={
        fullScreenMode
          ? "fixed inset-0 z-[100] bg-black text-white flex flex-col overflow-hidden"
          : "bg-card text-foreground rounded-2xl p-3 sm:p-4 border border-border shadow-sm space-y-4"
      }
    >
      {fullScreenMode ? (
        <>
          <header className="relative z-30 flex items-center gap-2 px-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 bg-card text-foreground border-b border-border shrink-0 w-full">
            <Link href={backHref || "/conductor"} className={ICON_BTN_LINK} aria-label="Back to hub" title="Back to hub">
              <ArrowLeft aria-hidden className="w-5 h-5" />
            </Link>
            <div className="min-w-0 flex-1">
              <h1 className="text-base font-semibold truncate">{busLabel}</h1>
              {departure && <p className="text-xs text-muted-foreground truncate">{departure}</p>}
            </div>
            {isCameraActive && (
              <IconButton label="Switch front / back camera" icon={<RefreshCw className="w-5 h-5" />} onClick={toggleCameraFacing} />
            )}
            {soundButton}
            {isCameraActive && (
              <Button variant="secondary" onClick={stopCamera}>
                Stop
              </Button>
            )}
          </header>
          {headerSlot}
          <div className="relative z-30 px-3 py-1 bg-card border-b border-border shrink-0 w-full">
            <div className="max-w-sm mx-auto" data-tour="conductor-scan-mode">{modeTabs}</div>
          </div>
        </>
      ) : (
        <div className="flex items-center justify-between gap-2">
          {modeTabs}
          {soundButton}
        </div>
      )}

      {/* Center viewport area */}
      <div className={fullScreenMode ? "flex-1 relative flex flex-col items-center justify-center min-h-0 w-full overflow-hidden" : "space-y-4"}>
        {activeTab === "CAMERA" && (
          <div className={fullScreenMode ? "absolute inset-0 w-full h-full flex flex-col items-center justify-center overflow-hidden" : "space-y-4"}>
            {/* Live camera viewfinder (kept mounted so the video ref stays valid) */}
            <div
              className={
                fullScreenMode
                  ? cn("absolute inset-0 w-full h-full bg-black flex-col items-center justify-center overflow-hidden", isCameraActive ? "flex" : "hidden")
                  : cn("relative aspect-[4/3] sm:aspect-video min-h-[260px] w-full rounded-2xl bg-black flex-col items-center justify-center overflow-hidden border border-border", isCameraActive ? "flex" : "hidden")
              }
            >
              <video ref={videoRef} className="w-full h-full object-cover" playsInline muted />
              <canvas ref={canvasRef} className="hidden" />

              {/* Aiming frame */}
              <div aria-hidden className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
                <div className="w-56 h-56 sm:w-64 sm:h-64 max-w-[70vw] max-h-[70vw] border-2 border-white/80 rounded-2xl flex items-end justify-center pb-3">
                  <span className="text-xs font-medium text-white bg-black/70 px-3 py-1 rounded-full">Point at the student&apos;s pass</span>
                </div>
              </div>

              {!fullScreenMode && (
                <div className="absolute top-2 inset-x-2 flex items-center justify-end gap-2 z-30">
                  <Button variant="secondary" onClick={toggleCameraFacing}>
                    <RefreshCw aria-hidden className="w-4 h-4" /> Flip
                  </Button>
                  <Button variant="secondary" onClick={stopCamera}>
                    <CameraOff aria-hidden className="w-4 h-4" /> Stop
                  </Button>
                </div>
              )}
            </div>

            {/* Camera off */}
            {!isCameraActive && (
              <div
                className={
                  fullScreenMode
                    ? "flex-1 flex flex-col items-center justify-center p-6 text-center max-w-sm mx-auto gap-4 z-20 my-auto text-white"
                    : "w-full rounded-2xl bg-subtle border border-border p-6 flex flex-col items-center justify-center text-center gap-3"
                }
              >
                <div aria-hidden className={cn("w-16 h-16 rounded-2xl flex items-center justify-center", fullScreenMode ? "bg-white/10 text-white" : "bg-card text-primary border border-border")}>
                  <QrCode className="w-8 h-8" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-semibold">Scan a pass</h2>
                  <p className={cn("text-sm max-w-xs mx-auto", fullScreenMode ? "text-white/80" : "text-muted-foreground")}>
                    Start the camera and point it at the student&apos;s QR pass.
                  </p>
                </div>
                <Button size="lg" block className="max-w-xs" style={passColourStyle(passColour)} onClick={() => startCamera(cameraFacing)} data-tour="conductor-scan-start">
                  <Camera aria-hidden className="w-5 h-5" /> Start camera
                </Button>
                <ColourCheckNote colour={passColour} className={cn("text-xs", fullScreenMode ? "text-white/80" : "text-muted-foreground")} />
              </div>
            )}

            {cameraError && (
              <div className={fullScreenMode ? "absolute inset-x-4 bottom-4 z-50 max-w-md mx-auto" : ""}>
                <Alert tone="danger" title="Camera problem">{cameraError}</Alert>
              </div>
            )}
          </div>
        )}

        {/* Typed code */}
        {activeTab === "MANUAL" && (
          <div className={fullScreenMode ? "flex-1 flex flex-col items-center justify-center p-4 w-full max-w-md mx-auto z-20 my-auto" : ""}>
            <form
              onSubmit={handleManualSubmit}
              className={cn("space-y-3 w-full", fullScreenMode && "p-4 rounded-2xl bg-card text-foreground border border-border")}
            >
              <Field label="Pass code, student ID or name">
                <Input
                  type="text"
                  inputMode="text"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  value={manualInput}
                  onChange={e => setManualInput(e.target.value)}
                  placeholder="e.g. GEHU-PASS-01"
                />
              </Field>
              <Button type="submit" size="lg" block loading={isProcessing} disabled={!manualInput.trim()}>
                <UserCheck aria-hidden className="w-5 h-5" /> Check pass
              </Button>
            </form>
          </div>
        )}

        {/* Full screen: result floats over the camera, under the header */}
        {fullScreenMode && lastResult && <QRScanResult result={lastResult} fullScreenMode onDismiss={() => setLastResult(null)} />}
      </div>

      {pendingVerification && (
        <QRIdentityCheck
          pending={pendingVerification}
          isProcessing={isProcessing}
          fullScreenMode={fullScreenMode}
          onConfirm={handleConfirmBoarding}
          onHold={trip ? handleConfirmRoaming : undefined}
          onReject={handleRejectMismatch}
          showTodayDetails={!trip}
        />
      )}

      {!fullScreenMode && lastResult && <QRScanResult result={lastResult} fullScreenMode={false} onDismiss={() => setLastResult(null)} />}

      {trip && (
        <QRBoardingQueue
          pendingBookings={pendingBookings}
          students={students}
          fullScreenMode={fullScreenMode}
          onPick={(b) => verifyPassCode(b.bookingCode || b.id, "Manual Secure Entry")}
        />
      )}
    </div>
  );
}

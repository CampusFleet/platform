"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import type { Booking, Student, Trip } from "@/lib/types";
import jsQR from "jsqr";
import { playChime, triggerHaptic } from "./scannerFeedback";

/**
 * All pass-scanner state and logic (camera, jsQR frame loop, /api/boarding/scan PREVIEW_VERIFY then
 * CONFIRM_BOARDING, /api/boarding/roaming seat hold). QRPassScanner.tsx only renders it.
 * Without a `trip` (manager scanner, /transport-manager/scan) no trip is sent and the server boards the
 * student on their own booking for today; the seat hold is not available then.
 */
export function useQrPassScanner({
  trip,
  bookings,
  students,
  onAttendanceSuccess,
}: {
  trip?: Trip | null;
  bookings: Booking[];
  students: Student[];
  onAttendanceSuccess: (studentName: string, method: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<"CAMERA" | "MANUAL">("CAMERA");
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<"environment" | "user">("environment");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState("");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);

  const [pendingVerification, setPendingVerification] = useState<{
    student: any;
    booking: any;
    rawCode: string;
    method: string;
    /** Bus the server resolved for this scan (bus number only; never a trip id). */
    bus?: { busNumber?: string | null } | null;
  } | null>(null);
  const [quickConfirmMode, setQuickConfirmMode] = useState(false);
  const [quickConfirmCountdown, setQuickConfirmCountdown] = useState<number | null>(null);

  const [lastResult, setLastResult] = useState<{
    status: "APPROVED" | "DUPLICATE" | "REJECTED" | "WRONG_BUS";
    studentName?: string;
        seatNumber?: string;
    photoUrl?: string;
    department?: string;
    boardedAt?: string;
    method?: string;
    message: string;
    timestamp?: string;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastScannedCodeRef = useRef<{ code: string; time: number }>({ code: "", time: 0 });

  const tripId = trip?.id;
  const tripBusId = trip?.busId;
  const tripBody = trip ? { tripId: trip.id, busId: trip.busId } : {};
  const tripBookings = trip ? bookings.filter(b => b.tripId === trip.id) : [];
  const pendingBookings = tripBookings.filter(b => b.status === "CONFIRMED" || b.status === "WAITLISTED");

  const verifyPassCode = useCallback(
    async (rawCode: string, method: "Optical QR Scanner" | "Manual Secure Entry" = "Optical QR Scanner") => {
      if (!rawCode || isProcessing) return;

      const now = Date.now();
      if (lastScannedCodeRef.current.code === rawCode && now - lastScannedCodeRef.current.time < 2500) {
        return;
      }
      lastScannedCodeRef.current = { code: rawCode, time: now };

      setIsProcessing(true);

      // Call authoritative backend API with PREVIEW_VERIFY action first
      try {
        const res = await fetch("/api/boarding/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "PREVIEW_VERIFY",
            qrData: rawCode,
            ...tripBody,
          }),
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
          if (soundEnabled) playChime("error");
          triggerHaptic("error");

          if (data.code === "WRONG_BUS" || data.status === "WRONG_BUS") {
            setLastResult({
              status: "WRONG_BUS",
              studentName: data.studentName || undefined,
              message: data.message || "This student is booked on another bus.",
              timestamp: new Date().toLocaleTimeString(),
            });
          } else if (data.code === "ACTIVE_CLASS_RESTRICTION" || data.status === "CLASS_RESTRICTION") {
            setLastResult({
              status: "REJECTED",
              studentName: data.activeClass?.studentName || data.studentName || "Student",
                            message: data.message || `Not allowed to board: the student has a class (${data.activeClass?.subject || data.subject || "lecture"}) right now.`,
              timestamp: new Date().toLocaleTimeString(),
            });
          } else if (data.code === "ALREADY_BOARDED" || data.status === "DUPLICATE") {
            if (soundEnabled) playChime("duplicate");
            triggerHaptic("warning");
            setLastResult({
              status: "DUPLICATE",
              studentName: data.student?.fullName || data.studentName || "Name not set",
                            seatNumber: data.booking?.seatNumber || data.seatNumber || "",
              photoUrl: data.student?.photoUrl || data.photoUrl || "",
              department: data.student?.department || data.department || "",
              boardedAt: data.booking?.boardedAt || data.boardedAt || "",
              message: data.message || `Already boarded: ${data.student?.fullName || "this student"} was checked in earlier. A pass works once per shift.`,
              timestamp: new Date().toLocaleTimeString(),
            });
          } else {
            setLastResult({
              status: "REJECTED",
              message: data.message || "This pass could not be verified. Do not let the student board on it.",
              timestamp: new Date().toLocaleTimeString(),
            });
          }
          setIsProcessing(false);
          return;
        }

        // Server responded READY_FOR_CONFIRMATION with verified student and photo details
        const studentInfo = data.student || { fullName: "Student" };
        const bookingInfo = data.booking || {};
        setPendingVerification({
          student: studentInfo,
          booking: bookingInfo,
          rawCode,
          method,
          bus: data.bus || null,
        });
        setIsProcessing(false);
        return;
      } catch {
        // Never verify passes locally: an unsigned code must not board if the server is unreachable.
        if (soundEnabled) playChime("error");
        triggerHaptic("error");
        setLastResult({
          status: "REJECTED",
          message: "Could not reach the server. Check the connection and scan again.",
          timestamp: new Date().toLocaleTimeString(),
        });
        setIsProcessing(false);
      }
    },
    [tripBookings, students, bookings, tripId, tripBusId, soundEnabled, isProcessing]
  );

  // Conductor marks attendance after confirming identity against passport photo
  const handleConfirmBoarding = useCallback(async () => {
    if (!pendingVerification) return;
    const { student, booking, rawCode, method, bus } = pendingVerification;
    setIsProcessing(true);
    let confirmedBus: string | null = bus?.busNumber || null;

    try {
      const res = await fetch("/api/boarding/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CONFIRM_BOARDING",
          qrData: rawCode,
          ...tripBody,
        }),
      });
      const data = await res.json();
      if (data?.bus?.busNumber) confirmedBus = data.bus.busNumber;
      if (!res.ok || !data.success) {
        if (data.code === "ALREADY_BOARDED" || data.status === "DUPLICATE") {
          if (soundEnabled) playChime("duplicate");
          triggerHaptic("warning");
          setLastResult({
            status: "DUPLICATE",
            studentName: student.fullName,
                        seatNumber: booking.seatNumber || booking.seat_number,
            photoUrl: student.photoUrl,
            department: student.department,
            boardedAt: booking.boardedAt,
            message: `Already boarded: ${student.fullName} was checked in earlier. This scan was not counted.`,
            timestamp: new Date().toLocaleTimeString(),
          });
        } else {
          if (soundEnabled) playChime("error");
          setLastResult({
            status: data.code === "WRONG_BUS" ? "WRONG_BUS" : "REJECTED",
            message: data.message || "Could not save the boarding. Scan again or mark the student on the passenger list.",
            timestamp: new Date().toLocaleTimeString(),
          });
        }
        setIsProcessing(false);
        setPendingVerification(null);
        return;
      }
    } catch {
      // No offline fallback: attendance is only recorded by the server (it checks pass, trip and method).
      if (soundEnabled) playChime("error");
      setLastResult({ status: "REJECTED", message: "No connection. Check the network and scan again, or mark the student on the passenger list.", timestamp: new Date().toLocaleTimeString() });
      setIsProcessing(false);
      setPendingVerification(null);
      return;
    }

    const isStanding = booking.passengerType === "STANDING_TILL_MERGE" || booking.passenger_type === "STANDING_TILL_MERGE";

    if (soundEnabled) playChime("success");
    triggerHaptic("success");

    // Manager scanner (no trip): say which bus the student was boarded on.
    const onBus = !trip && confirmedBus ? ` on ${/^bus\b/i.test(confirmedBus) ? confirmedBus : `Bus ${confirmedBus}`}` : "";
    setLastResult({
      status: "APPROVED",
      studentName: student.fullName,
      seatNumber: isStanding ? "Standing" : (booking.seatNumber || booking.seat_number || ""),
      method,
      message: isStanding
        ? `Boarded${onBus}. Standing until ${booking.mergeStopName || "the merge stop"}.`
        : booking.seatNumber || booking.seat_number
          ? `Boarded${onBus}. Seat ${booking.seatNumber || booking.seat_number}.`
          : `Boarded${onBus}. No seat yet.`,
      timestamp: new Date().toLocaleTimeString(),
    });

    onAttendanceSuccess(student.fullName, method);
    setIsProcessing(false);
    setPendingVerification(null);
    setManualInput("");
  }, [pendingVerification, trip, tripId, tripBusId, soundEnabled, onAttendanceSuccess]);

  // Conductor marks seat held for student to freely roam campus until bus fills
  const handleConfirmRoaming = useCallback(async () => {
    if (!pendingVerification) return;
    const { student, booking, method } = pendingVerification;
    // The seat hold needs a trip (crew scanner only).
    if (!trip) return handleConfirmBoarding();
    setIsProcessing(true);

    try {
      const res = await fetch("/api/boarding/roaming", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CHECK_IN_ROAMING",
          studentId: student.id || booking.studentId,
          bookingId: booking.id,
          tripId: trip.id,
          busId: trip.busId,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (soundEnabled) playChime("success");
        triggerHaptic("success");

        setLastResult({
          status: "APPROVED",
          studentName: student.fullName,
                    seatNumber: booking.seatNumber || booking.seat_number || "",
          method,
          message: `Seat held. ${student.fullName} can walk around campus without leaving a bag on the seat. Their phone rings when the bus is about to leave.`,
          timestamp: new Date().toLocaleTimeString(),
        });

        onAttendanceSuccess(student.fullName, "Seat Hold & Campus Roam");
        setIsProcessing(false);
        setPendingVerification(null);
        setManualInput("");
        return;
      }
    } catch (e) {
      console.warn("Failed to check-in roaming on server, falling back to regular boarding", e);
    }

    handleConfirmBoarding();
  }, [pendingVerification, trip, tripId, tripBusId, soundEnabled, onAttendanceSuccess, handleConfirmBoarding]);

  const handleRejectMismatch = useCallback(() => {
    if (!pendingVerification) return;
    const { student } = pendingVerification;

    if (soundEnabled) playChime("error");
    triggerHaptic("error");

    setLastResult({
      status: "REJECTED",
      studentName: student.fullName,
            message: `Not allowed to board: the face does not match the photo on file for ${student.fullName}.`,
      timestamp: new Date().toLocaleTimeString(),
    });

    setPendingVerification(null);
    setIsProcessing(false);
    setManualInput("");
  }, [pendingVerification, soundEnabled]);

  const scanVideoFrame = useCallback(() => {
    if (!videoRef.current || !canvasRef.current || !isCameraActive) return;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    if (video.readyState === video.HAVE_ENOUGH_DATA && ctx) {
      canvas.height = video.videoHeight;
      canvas.width = video.videoWidth;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: "dontInvert",
      });

      if (code && code.data) {
        verifyPassCode(code.data, "Optical QR Scanner");
      }
    }

    if (isCameraActive) {
      animationFrameRef.current = requestAnimationFrame(scanVideoFrame);
    }
  }, [isCameraActive, verifyPassCode]);

  const startCamera = async (facing: "environment" | "user" = cameraFacing) => {
    setCameraError(null);
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError("This browser cannot use the camera. Use Type code instead.");
        return;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
        });
      }

      streamRef.current = stream;
      setIsCameraActive(true);

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute("playsinline", "true");
        await videoRef.current.play().catch(() => {});
      }
    } catch (err: any) {
      console.warn("Camera init error:", err);
      setCameraError(err?.message || "The camera is blocked or in use. Allow camera access for this site and try again.");
      setIsCameraActive(false);
    }
  };

  const stopCamera = () => {
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
  };

  const toggleCameraFacing = () => {
    const nextFacing = cameraFacing === "environment" ? "user" : "environment";
    setCameraFacing(nextFacing);
    if (isCameraActive) {
      startCamera(nextFacing);
    }
  };

  useEffect(() => {
    if (isCameraActive && streamRef.current && videoRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.setAttribute("playsinline", "true");
      videoRef.current.play().catch(() => {});
    }
  }, [isCameraActive]);

  useEffect(() => {
    if (isCameraActive) {
      animationFrameRef.current = requestAnimationFrame(scanVideoFrame);
    }
    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, [isCameraActive, scanVideoFrame]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    verifyPassCode(manualInput.trim(), "Manual Secure Entry");
  };

  return {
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
  };
}

export type QrPassScannerState = ReturnType<typeof useQrPassScanner>;
export type PendingVerification = NonNullable<QrPassScannerState["pendingVerification"]>;
export type ScanResult = NonNullable<QrPassScannerState["lastResult"]>;

"use client";

import React, { useState, useEffect } from "react";
import {
  playBusFullAlarm,
  stopAlarm,
  playBoardingConfirmedChime,
  primeAudioContext,
} from "@/lib/transit-sound";
import { CheckCircle2, Volume2, VolumeX, Footprints, BusFront, Clock } from "lucide-react";
import { Badge, Button, useToast } from "@/components/ui";
import type { Booking, Trip, Bus } from "@/lib/types";

interface BusDepartureAlertModalProps {
  booking?: Booking | null;
  trip?: Trip | null;
  bus?: Bus | null;
  activeAlert?: {
    id: string;
    alertType: string;
    message: string;
    triggeredAt: string;
    triggeredBy?: string;
  } | null;
  onStatusChange?: (newStatus: "ONBOARD_CONFIRMED" | "RUNNING_TO_BUS") => void;
}

export default function BusDepartureAlertModal({
  booking,
  trip,
  bus,
  activeAlert,
  onStatusChange,
}: BusDepartureAlertModalProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [graceSecondsLeft, setGraceSecondsLeft] = useState<number | null>(null);
  const [confirmedOnboard, setConfirmedOnboard] = useState(false);

  // Trigger modal when an active alert arrives
  useEffect(() => {
    if (activeAlert && (!booking?.roamingStatus || booking.roamingStatus === "ROAMING")) {
      setIsOpen(true);
      if (!isMuted) {
        playBusFullAlarm();
      }
    }
  }, [activeAlert, booking?.roamingStatus, isMuted]);

  // Handle countdown for running grace
  useEffect(() => {
    if (graceSecondsLeft === null || graceSecondsLeft <= 0) return;
    const interval = setInterval(() => {
      setGraceSecondsLeft((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [graceSecondsLeft]);

  // Clean up sound when unmounting
  useEffect(() => {
    return () => {
      stopAlarm();
    };
  }, []);

  const handleMuteToggle = () => {
    if (!isMuted) {
      stopAlarm();
      setIsMuted(true);
    } else {
      setIsMuted(false);
      playBusFullAlarm();
    }
  };

  // 1. Student taps "Yes, I am already in the bus"
  const toast = useToast();
  const handleConfirmOnboard = async () => {
    stopAlarm();
    playBoardingConfirmedChime();
    setIsSubmitting(true);

    try {
      if (booking?.id) {
        const res = await fetch("/api/boarding/roaming", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "CONFIRM_ONBOARD",
            bookingId: booking.id,
            studentId: booking.studentId,
          }),
        });
        const data = await res.json().catch(() => ({}));
        // Only say "you're on board" when the server agreed; otherwise the conductor still sees the student missing.
        if (!res.ok || data?.success === false) {
          toast(data?.error || "Could not confirm you are on the bus. Show your pass to the conductor.", { tone: "error" });
          return;
        }
      }
      setConfirmedOnboard(true);
      if (onStatusChange) onStatusChange("ONBOARD_CONFIRMED");
      setTimeout(() => {
        setIsOpen(false);
      }, 2000);
    } catch (err) {
      console.error("Failed to confirm onboard:", err);
      toast("No connection. Show your pass to the conductor.", { tone: "error" });
    } finally {
      setIsSubmitting(false);
    }
  };

  // 2. Student taps "Running to Bus! Hold 2 mins"
  const handleRunningToBus = async () => {
    stopAlarm();
    setIsSubmitting(true);
    setGraceSecondsLeft(120); // 2 minute countdown

    try {
      if (booking?.id) {
        const res = await fetch("/api/boarding/roaming", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "RUNNING_TO_BUS",
            bookingId: booking.id,
            studentId: booking.studentId,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data?.success === false) {
          toast(data?.error || "The conductor did not get your message. Call the conductor.", { tone: "error" });
        }
      }
      if (onStatusChange) onStatusChange("RUNNING_TO_BUS");
    } catch (err) {
      console.error("Failed to signal running:", err);
      toast("No connection: the conductor did not get your message. Call the conductor.", { tone: "error" });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  const busLine = [bus?.registrationNo, booking?.seatNumber ? `Seat ${booking.seatNumber}` : null].filter(Boolean).join(" · ");

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/50 animate-in fade-in duration-200">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="departure-alert-title"
        className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto bg-card border border-border text-foreground rounded-t-2xl sm:rounded-2xl px-5 pt-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] sm:pb-5 shadow-lg space-y-4"
      >
        <div className="flex items-center justify-between gap-3">
          <Badge tone="amber" dot>
            Departure alert
          </Badge>
          <Button variant="secondary" onClick={handleMuteToggle} aria-pressed={isMuted}>
            {isMuted ? <VolumeX aria-hidden className="w-4 h-4" /> : <Volume2 aria-hidden className="w-4 h-4 text-success" />}
            <span>{isMuted ? "Sound off" : "Silence alarm"}</span>
          </Button>
        </div>

        {confirmedOnboard ? (
          <div className="text-center py-4 space-y-2" role="status">
            <div aria-hidden className="w-12 h-12 rounded-full bg-success-soft text-success mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h2 id="departure-alert-title" className="text-base font-semibold text-foreground">
              You&apos;re marked on board
            </h2>
            <p className="text-sm text-muted-foreground max-w-xs mx-auto">The conductor&apos;s list now shows you as seated.</p>
          </div>
        ) : graceSecondsLeft !== null ? (
          <div className="text-center space-y-4">
            <div aria-hidden className="w-12 h-12 rounded-full bg-warning-soft text-warning mx-auto flex items-center justify-center">
              <Footprints className="w-6 h-6" />
            </div>
            <div>
              <h2 id="departure-alert-title" className="text-base font-semibold text-foreground">
                The bus is waiting 2 minutes
              </h2>
              <p className="text-sm text-muted-foreground mt-1">The crew knows you are on your way.</p>
            </div>
            <div
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-warning-soft text-warning text-2xl font-bold tabular-nums"
              aria-label={`${Math.floor(graceSecondsLeft / 60)} minutes ${graceSecondsLeft % 60} seconds left`}
            >
              <Clock aria-hidden className="w-5 h-5" />
              <span aria-hidden>
                {Math.floor(graceSecondsLeft / 60)}:{String(graceSecondsLeft % 60).padStart(2, "0")}
              </span>
            </div>
            <Button block size="lg" variant="success" onClick={handleConfirmOnboard}>
              <CheckCircle2 aria-hidden className="w-5 h-5" /> I&apos;m on the bus now
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-3 p-3 rounded-xl bg-subtle min-w-0">
              <div aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-primary text-primary-foreground flex items-center justify-center">
                <BusFront className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-base font-semibold text-foreground truncate">{bus?.busNumber ? `Bus ${bus.busNumber}` : "Your bus"}</div>
                {busLine && <div className="text-xs text-muted-foreground truncate">{busLine}</div>}
              </div>
            </div>

            <div className="space-y-1">
              <h2 id="departure-alert-title" className="text-xl font-bold text-foreground">
                Your bus is about to leave
              </h2>
              <p className="text-sm text-muted-foreground">The conductor is doing the final check. Are you on the bus?</p>
            </div>

            <div className="space-y-2">
              <Button block size="lg" variant="success" onClick={handleConfirmOnboard} disabled={isSubmitting}>
                <CheckCircle2 aria-hidden className="w-5 h-5" /> Yes, I&apos;m on the bus
              </Button>
              <Button block size="lg" variant="secondary" onClick={handleRunningToBus} disabled={isSubmitting}>
                <Footprints aria-hidden className="w-5 h-5 text-warning" /> I&apos;m coming, wait 2 minutes
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

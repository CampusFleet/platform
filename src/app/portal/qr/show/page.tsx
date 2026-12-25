"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { store } from "@/lib/client-store";
import { QRCodeSVG } from "qrcode.react";
import { ArrowLeft, RefreshCw, UserRound } from "lucide-react";
import { Alert, Badge, Card, Skeleton } from "@/components/ui";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { useAutoTour } from "@/components/tour/TourProvider";
import { STUDENT_PASS_TOUR_ID, studentPassTourSteps } from "@/lib/tours/student";
import { usePassColour } from "@/lib/boarding/use-pass-colour";
import { PASS_TEXT } from "@/lib/boarding/pass-colour-shared";
import { PASS_STAFF_CHECK_LINE, passBusLine } from "@/lib/boarding/check-in-copy";

type SignedPass = { type: "DYNAMIC_PASS"; studentId: string; window: number; sig: string; refreshInMs: number };

/**
 * Bus pass, always available (not a switchable boarding method). The QR payload is signed by the server
 * (GET /api/students/pass-token) and scanned by the conductor or a transport manager, so it cannot be forged
 * or replayed after ~2 minutes. For a quick look check, the card colour changes every second and is the same
 * on every student's pass and on the conductor's Scan button; the live clock shows it is not a screenshot.
 */
export default function ShowQRPage() {
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [activeStudent, setActiveStudent] = useState<any>(null);
  const [photoError, setPhotoError] = useState(false);
  const [pass, setPass] = useState<SignedPass | null>(null);
  const [passError, setPassError] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const { colour, serverNowMs, accept } = usePassColour();
  /** Today's assigned bus (bus number, seat, shift name); null = nothing booked today; undefined = not loaded yet. */
  const [bus, setBus] = useState<{ busNumber: number | string | null; shiftName: string | null; seatNumber?: string | null } | null | undefined>(undefined);

  const resolveStudent = useCallback(() => {
    const user = store.getCurrentUser();
    setCurrentUser(user);
    if (!user) return;
    const student =
      store.getStudents().find(
        (s) => (user.studentId && s.id === user.studentId) || s.userId === user.id || s.email?.toLowerCase() === user.email?.toLowerCase()
      ) || null;
    setActiveStudent(student);
  }, []);

  useEffect(() => {
    resolveStudent();
    return store.subscribe(resolveStudent);
  }, [resolveStudent]);

  // Fetch a signed pass, then refresh exactly when the server says the window rolls over.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const sentAt = Date.now();
        const res = await fetch("/api/students/pass-token", { cache: "no-store" });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok || !data.success) throw new Error(data.error || "Could not load your pass.");
        accept(data.colours, sentAt, Date.now());
        setBus(data.bus ?? null);
        setPass(data.pass);
        setPassError(null);
        setExpiresAt(Date.now() + data.pass.refreshInMs);
        timer = setTimeout(load, data.pass.refreshInMs + 250);
      } catch (e: any) {
        if (cancelled) return;
        setPassError(e.message || "Could not load your pass.");
        timer = setTimeout(load, 5000);
      }
    };
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [accept]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const studentName: string | null = activeStudent?.fullName || currentUser?.fullName || null;
  const studentIdCode = activeStudent?.studentIdCode || "Not set";
  const safePhotoUrl = useMemo(
    () => getSafePhotoUrl(activeStudent?.photoUrl || currentUser?.photoUrl || null),
    [activeStudent?.photoUrl, currentUser?.photoUrl]
  );
  const qrValue = useMemo(
    () => (pass ? JSON.stringify({ type: pass.type, studentId: pass.studentId, window: pass.window, sig: pass.sig }) : ""),
    [pass]
  );
  const secondsRemaining = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const live = Boolean(pass && colour);
  // "08:12:45 · Fri 12 Dec" in IST, on the server clock.
  const clock = useMemo(() => {
    const d = new Date(serverNowMs);
    const time = d.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
    const day = d.toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).replace(",", "");
    return `${time} · ${day}`;
  }, [serverNowMs]);
  useAutoTour(STUDENT_PASS_TOUR_ID, studentPassTourSteps, Boolean(pass));

  return (
    <div className="w-full max-w-sm mx-auto space-y-3">
      <Link
        href="/portal/qr"
        className="inline-flex items-center gap-1.5 h-11 -ml-2 px-2 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft aria-hidden className="w-4 h-4" /> How to board
      </Link>

      {/* Card colour = the colour of this second, the same on every student's pass and the conductor's button. */}
      <Card
        className="flex flex-col items-center text-center gap-4 transition-colors duration-300 motion-reduce:transition-none"
        style={live ? { backgroundColor: colour!, color: PASS_TEXT, borderColor: "transparent" } : undefined}
      >
        <div className="flex items-center justify-between w-full gap-2">
          <h1 className={live ? "text-base font-semibold" : "text-base font-semibold text-foreground"}>Bus pass</h1>
          {live ? (
            <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-white/70 text-xs font-semibold tabular-nums" style={{ color: PASS_TEXT }}>
              <span aria-hidden className="w-2 h-2 rounded-full bg-success motion-safe:animate-pulse" />
              Valid · {clock}
            </span>
          ) : pass ? (
            <Badge tone="amber">Reconnecting…</Badge>
          ) : passError ? (
            <Badge tone="red">Not loaded</Badge>
          ) : (
            <Badge>Loading</Badge>
          )}
        </div>

        <div data-tour="student-pass-photo" className="w-20 h-20 rounded-2xl overflow-hidden bg-subtle border-2 border-success flex items-center justify-center">
          {safePhotoUrl && !photoError ? (
            <img src={safePhotoUrl} alt={studentName ? `Photo of ${studentName}` : "Your photo"} className="w-full h-full object-cover" onError={() => setPhotoError(true)} />
          ) : studentName ? (
            <span aria-hidden className="text-xl font-bold text-primary">
              {studentName.slice(0, 2).toUpperCase()}
            </span>
          ) : (
            <UserRound aria-hidden className="w-8 h-8 text-muted-foreground" />
          )}
        </div>

        {/* QR stays on white in dark mode so scanners can read it. */}
        <div data-tour="student-pass-qr" className="p-4 bg-white rounded-2xl border border-border w-full max-w-[260px] aspect-square flex items-center justify-center" aria-live="polite">
          {pass ? (
            <QRCodeSVG value={qrValue} size={220} level="M" includeMargin={false} style={{ width: "100%", height: "100%" }} role="img" aria-label="Your boarding QR code" />
          ) : passError ? (
            <Alert tone="danger" className="text-left">
              {passError} Trying again…
            </Alert>
          ) : (
            <Skeleton className="w-full h-full bg-black/10" />
          )}
        </div>

        {pass && (
          <div data-tour="student-pass-timer" className="w-full space-y-1.5">
            <p className={live ? "flex items-center justify-center gap-1.5 text-xs font-medium" : "flex items-center justify-center gap-1.5 text-xs font-medium text-muted-foreground"}>
              <RefreshCw aria-hidden className="w-4 h-4" />
              <span>
                New code in <strong className="tabular-nums">{secondsRemaining}s</strong>
              </span>
            </p>
            <div aria-hidden className="w-full h-1 bg-black/10 rounded-full overflow-hidden">
              <div className="h-full bg-black/60 transition-all duration-1000 ease-linear rounded-full" style={{ width: `${Math.min(100, (secondsRemaining / 60) * 100)}%` }} />
            </div>
          </div>
        )}

        <div data-tour="student-pass-name" className="space-y-0.5 min-w-0 w-full">
          <p className={live ? "text-xl font-bold truncate" : "text-xl font-bold text-foreground truncate"}>{studentName || "Name not set"}</p>
          <p className={live ? "text-sm truncate" : "text-sm text-muted-foreground truncate"}>Student ID: {studentIdCode}</p>
        </div>

        {bus !== undefined && (
          <div
            data-tour="student-pass-bus"
            className={live ? "w-full rounded-xl bg-white/70 px-3 py-2" : "w-full rounded-xl bg-subtle px-3 py-2"}
            style={live ? { color: PASS_TEXT } : undefined}
          >
            {bus?.busNumber != null ? (
              <>
                <p className="text-xs font-medium">Assigned bus</p>
                <p className="text-2xl font-bold tabular-nums leading-tight">{passBusLine(bus.busNumber, bus.seatNumber)}</p>
                {bus.shiftName && <p className="text-sm truncate">{bus.shiftName}</p>}
              </>
            ) : (
              <p className="text-sm font-medium">No bus booked today</p>
            )}
          </div>
        )}

        <p className={live ? "text-sm max-w-[260px]" : "text-sm text-muted-foreground max-w-[260px]"}>
          Show this to the conductor. The colour changes every second and matches the conductor&apos;s Scan button; a screenshot does not.
        </p>
        <p data-tour="student-pass-staff-check" className={live ? "text-sm font-medium max-w-[260px]" : "text-sm font-medium text-foreground max-w-[260px]"}>
          {PASS_STAFF_CHECK_LINE}
        </p>
      </Card>
    </div>
  );
}

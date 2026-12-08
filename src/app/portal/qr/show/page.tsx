"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { store } from "@/lib/client-store";
import { QRCodeSVG } from "qrcode.react";
import { ArrowLeft, RefreshCw, UserRound } from "lucide-react";
import { Alert, Badge, Card, Skeleton } from "@/components/ui";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { useAttendancePolicy, PolicyStandbyScreen } from "@/lib/attendance";
import { useAutoTour } from "@/components/tour/TourProvider";
import { STUDENT_PASS_TOUR_ID, studentPassTourSteps } from "@/lib/tours/student";

type SignedPass = { type: "DYNAMIC_PASS"; studentId: string; window: number; sig: string; refreshInMs: number };

/**
 * Live boarding pass. The QR payload is signed by the server (GET /api/students/pass-token)
 * and verified by the conductor scanner, so it cannot be forged or replayed after ~2 minutes.
 */
export default function ShowQRPage() {
  const { locks } = useAttendancePolicy();
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [activeStudent, setActiveStudent] = useState<any>(null);
  const [photoError, setPhotoError] = useState(false);
  const [pass, setPass] = useState<SignedPass | null>(null);
  const [passError, setPassError] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(Date.now());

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
    if (!locks.dynamicQr) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const res = await fetch("/api/students/pass-token", { cache: "no-store" });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok || !data.success) throw new Error(data.error || "Could not load your pass.");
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
  }, [locks.dynamicQr]);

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
  useAutoTour(STUDENT_PASS_TOUR_ID, studentPassTourSteps, locks.dynamicQr && Boolean(pass));

  if (!locks.dynamicQr) {
    return (
      <div className="min-h-[60dvh] flex flex-col justify-center items-center">
        <PolicyStandbyScreen
          pageTitle="QR Pass"
          pageFeature="Showing a QR pass to the conductor"
          requiredModeDescription="Use one of the boarding methods below."
          returnHref="/portal"
          returnLabel="Go to My Commute"
        />
      </div>
    );
  }

  return (
    <div className="w-full max-w-sm mx-auto space-y-3">
      <Link
        href="/portal/qr"
        className="inline-flex items-center gap-1.5 h-11 -ml-2 px-2 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft aria-hidden className="w-4 h-4" /> How to board
      </Link>

      <Card className="flex flex-col items-center text-center gap-4">
        <div className="flex items-center justify-between w-full gap-2">
          <h1 className="text-base font-semibold text-foreground">Your boarding pass</h1>
          {pass ? (
            <Badge tone="green" dot>
              Valid now
            </Badge>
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
            <p className="flex items-center justify-center gap-1.5 text-xs font-medium text-muted-foreground">
              <RefreshCw aria-hidden className="w-4 h-4 text-primary" />
              <span>
                New code in <strong className="tabular-nums text-foreground">{secondsRemaining}s</strong>
              </span>
            </p>
            <div aria-hidden className="w-full h-1 bg-subtle rounded-full overflow-hidden">
              <div className="h-full bg-primary transition-all duration-1000 ease-linear rounded-full" style={{ width: `${Math.min(100, (secondsRemaining / 60) * 100)}%` }} />
            </div>
          </div>
        )}

        <div data-tour="student-pass-name" className="space-y-0.5 min-w-0 w-full">
          <p className="text-xl font-bold text-foreground truncate">{studentName || "Name not set"}</p>
          <p className="text-sm text-muted-foreground truncate">Student ID: {studentIdCode}</p>
        </div>

        <p className="text-sm text-muted-foreground max-w-[260px]">Show this screen to the conductor. The code changes every minute, so screenshots stop working.</p>
      </Card>
    </div>
  );
}

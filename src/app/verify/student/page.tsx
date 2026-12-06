"use client";

import React, { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { ShieldCheck, CheckCircle2, AlertTriangle, Bus, MapPin, Clock, ArrowLeft, RefreshCw, GraduationCap } from "lucide-react";
import { Badge, Button, EmptyState, Skeleton } from "@/components/ui";


// Session/DB access: render per request.
export const dynamic = "force-dynamic";
function VerifyStudentContent() {
  const searchParams = useSearchParams();
  const studentId = searchParams.get("id") || searchParams.get("studentId");

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [currentTimestamp, setCurrentTimestamp] = useState<string>("");

  // Live anti-screenshot timestamp ticker
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setCurrentTimestamp(
        now.toLocaleString("en-IN", {
          timeZone: "Asia/Kolkata",
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: true,
        })
      );
    };
    updateTime();
    const timer = setInterval(updateTime, 1000);
    return () => clearInterval(timer);
  }, []);

  const fetchVerification = async () => {
    if (!studentId) {
      setError("No student ID specified in verification link.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/students/verify?id=${encodeURIComponent(studentId)}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.message || "Unable to verify this student pass.");
      } else {
        setData(json.student);
      }
    } catch {
      setError("Network error while connecting to institutional verification network.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchVerification();
  }, [studentId]);

  return (
    <main id="main" className="min-h-dvh bg-background text-foreground flex flex-col items-center justify-start sm:justify-center p-4 sm:p-6">
      <div className="w-full max-w-md space-y-4">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/portal"
            className="inline-flex items-center gap-1.5 h-11 -ml-2 px-2 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft aria-hidden className="w-4 h-4" />
            <span>CampusFleet</span>
          </Link>
          <span className="text-xs font-medium text-muted-foreground">Student pass check</span>
        </div>

        <div className="bg-card border border-border rounded-2xl p-4 sm:p-6 shadow-sm space-y-5" aria-busy={loading}>
          {loading ? (
            <div className="space-y-4">
              <Skeleton className="h-10 w-2/3" />
              <div className="flex items-center gap-4">
                <Skeleton className="w-24 h-24 rounded-2xl" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-6 w-3/4" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </div>
              <p role="status" className="sr-only">Checking this pass…</p>
            </div>
          ) : error ? (
            <EmptyState
              icon={<AlertTriangle className="w-6 h-6 text-danger" />}
              title="Pass not verified"
              action={
                <Button variant="secondary" onClick={fetchVerification}>
                  <RefreshCw aria-hidden className="w-4 h-4" /> Try again
                </Button>
              }
            >
              {error}
            </EmptyState>
          ) : data ? (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-border">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-success-soft text-success flex items-center justify-center">
                    <ShieldCheck className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-foreground truncate">Student ID</h2>
                    <p className="text-xs text-muted-foreground">Identity verified</p>
                  </div>
                </div>
                <Badge tone="green">
                  <CheckCircle2 aria-hidden className="w-3.5 h-3.5" /> Pass active
                </Badge>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-4 bg-subtle p-4 rounded-2xl">
                <div className="w-24 h-24 shrink-0 rounded-2xl overflow-hidden bg-card border border-border">
                  {data.photoUrl ? (
                    <img
                      src={getSafePhotoUrl(data.photoUrl)}
                      alt={`Photo of ${data.fullName}`}
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        (e.currentTarget as HTMLElement).style.display = "none";
                        const fallback = document.getElementById("verify-avatar-fallback");
                        if (fallback) fallback.style.display = "flex";
                      }}
                    />
                  ) : null}
                  <div
                    id="verify-avatar-fallback"
                    aria-hidden
                    style={{ display: data.photoUrl ? "none" : "flex" }}
                    className="w-full h-full items-center justify-center bg-brand-50 dark:bg-brand-950 text-primary font-bold text-2xl"
                  >
                    {data.fullName.slice(0, 2).toUpperCase()}
                  </div>
                </div>

                <div className="text-center sm:text-left space-y-1 min-w-0">
                  <h1 className="text-xl font-bold text-foreground break-words">{data.fullName}</h1>
                  <p className="text-sm font-mono text-muted-foreground">
                    Student ID: <span className="font-semibold text-foreground">{data.studentIdCode || "Not set"}</span>
                  </p>
                  <p className="text-xs text-muted-foreground flex items-center justify-center sm:justify-start gap-1.5">
                    <GraduationCap aria-hidden className="w-4 h-4 shrink-0" />
                    <span className="min-w-0 truncate">
                      {[data.department, data.className].filter(Boolean).join(" · ") || "Department not set"}
                    </span>
                  </p>
                </div>
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl border border-border min-w-0">
                  <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Bus aria-hidden className="w-4 h-4" /> Route
                  </dt>
                  <dd className="mt-0.5 text-sm font-semibold text-foreground truncate">{data.routeName || "Not set"}</dd>
                </div>
                <div className="p-3 rounded-xl border border-border min-w-0">
                  <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <MapPin aria-hidden className="w-4 h-4" /> Stop
                  </dt>
                  <dd className="mt-0.5 text-sm font-semibold text-foreground truncate">{data.stopName || "Not set"}</dd>
                </div>
              </dl>

              <div className="p-3 rounded-xl bg-subtle text-center space-y-1">
                <p className="flex items-center justify-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <span aria-hidden className="w-2 h-2 rounded-full bg-success animate-pulse" />
                  <Clock aria-hidden className="w-4 h-4" /> Live time
                </p>
                <p className="text-sm font-mono font-semibold text-foreground tabular-nums">{currentTimestamp || "…"}</p>
                <p className="text-xs text-muted-foreground">The clock must be moving. A screenshot is not a valid pass.</p>
              </div>
            </div>
          ) : null}

          <p className="pt-4 border-t border-border text-center text-xs text-muted-foreground">
            Checked against CampusFleet records.
          </p>
        </div>
      </div>
    </main>
  );
}

export default function VerifyStudentPage() {
  return (
    <Suspense fallback={
      <div role="status" className="min-h-dvh bg-background text-muted-foreground flex items-center justify-center text-sm">
        Checking this pass…
      </div>
    }>
      <VerifyStudentContent />
    </Suspense>
  );
}

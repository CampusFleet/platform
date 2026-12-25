"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAttendancePolicy } from "@/lib/attendance";
import { faceIdRequiredAtOnboarding } from "@/lib/attendance/locks";
import { saveOnboardingDraft, loadOnboardingDraft, clearOnboardingDraft } from "@/lib/onboarding-cache";
import { Alert, Button, Skeleton } from "@/components/ui";
import {
  OnboardingHeader,
  DetailsSection,
  HomePickupSection,
  LiveFaceCapture,
  PhotoFaceIdSection,
  EMPTY_FORM,
  formProblems,
  semesterOf,
  realPhone,
  realText,
  type AcademicData,
  type CampusOption,
  type CaptureMode,
  type HomeLocation,
  type OnboardingForm,
  type PickupOption,
} from "@/components/portal/onboarding";

/**
 * Single-page onboarding, details only (fares plan F4): details → home and pickup stop → live pass photo →
 * Face ID (required only when Face ID runs on every bus: `faceIdRequiredAtOnboarding`; optional during a
 * pilot on some buses). "Save and continue" goes to
 * /portal/plan, where the student picks the semester pass or pay per trip. No payment here.
 *
 * - Everything shown comes from the server: campuses (/api/students/onboarding GET), classes
 *   (/api/academic/cascade), stops/zone/fee (/api/students/pickup-options). No placeholder values.
 * - POST /api/students/onboarding saves the profile (creating the students row) before the camera
 *   opens, because enroll-v2 and the portrait route need that row.
 * - The pass photo is never uploaded from a file and never sent through /api/students/profile.
 * - Students who can already ride are redirected to /portal by onboarding/layout.tsx on the server.
 */

const isStoredPortrait = (url?: string | null) => Boolean(url && url.startsWith("/api/biometrics/portrait/"));

function emailStudentId(email?: string | null): string {
  const local = (email || "").split("@")[0] || "";
  const m = local.match(/\b\d{7,10}\b/) || local.match(/([a-zA-Z]{1,4}-\d{6,10})/i);
  return m ? m[0].toUpperCase() : "";
}

export default function StudentOnboardingPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | undefined>();
  const [campuses, setCampuses] = useState<CampusOption[]>([]);
  const [academic, setAcademic] = useState<AcademicData>({ courses: [], branches: [], specializations: [], classes: [] });

  const [form, setForm] = useState<OnboardingForm>(EMPTY_FORM);
  const set = useCallback((patch: Partial<OnboardingForm>) => setForm((f) => ({ ...f, ...patch })), []);

  const [options, setOptions] = useState<PickupOption[]>([]);
  const [outOfServiceArea, setOutOfServiceArea] = useState(false);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const userPickedStop = useRef(false);

  const [photo, setPhoto] = useState<{ url: string; preview: string } | null>(null);
  const [faceIdDone, setFaceIdDone] = useState(false);
  // Face ID blocks "Save and continue" only when it runs on every bus; during a pilot it stays optional.
  const { locks } = useAttendancePolicy();
  const faceIdRequired = faceIdRequiredAtOnboarding(locks);
  const faceIdPilot = locks.faceId && !faceIdRequired;
  const [consent, setConsent] = useState(false);
  // Nothing is saved (so no student account exists) until the Terms are accepted.
  const [termsAccepted, setTermsAccepted] = useState(false);
  // Version in force (GET /api/terms); the server rejects any other version.
  const [termsVersion, setTermsVersion] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/terms", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setTermsVersion(d?.current?.version ?? null))
      .catch(() => undefined);
  }, []);
  const [capture, setCapture] = useState<CaptureMode | null>(null);
  const [captureAppend, setCaptureAppend] = useState(false);
  const [extraLook, setExtraLook] = useState(false);

  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"photo" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  // Face ID status survives reloads: an enrolled student sees "Set up", not a fresh setup that
  // would revoke their templates.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/biometrics/consent", { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.enrolled && !d.needsReconsent) {
          setFaceIdDone(true);
          setConsent(true);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  // ── Initial data ─────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [sessionRes, meRes, cascadeRes, campusRes] = await Promise.all([
          fetch("/api/auth/session", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
          fetch("/api/students/me", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
          fetch("/api/academic/cascade").then((r) => r.json()),
          fetch("/api/students/onboarding", { cache: "no-store" }).then((r) => r.json()),
        ]);
        if (cancelled) return;
        if (!cascadeRes.success || !campusRes.success) throw new Error("load");
        const user = sessionRes.user || {};
        const s = meRes.student || null;
        const ac: AcademicData = {
          courses: cascadeRes.courses || [],
          branches: cascadeRes.branches || [],
          specializations: cascadeRes.specializations || [],
          classes: cascadeRes.classes || [],
        };
        const camps: CampusOption[] = campusRes.campuses || [];
        setAcademic(ac);
        setCampuses(camps);
        setUserId(user.id);

        // Saved profile first, then the local draft, then values we can derive (never invented).
        const draft = loadOnboardingDraft(user.id);
        const classId = s?.classId || draft?.selectedClassId || "";
        const cls = ac.classes.find((c) => c.id === classId);
        const lat = s?.homeLatitude ?? draft?.homeLat;
        const lng = s?.homeLongitude ?? draft?.homeLng;
        const address = realText(s?.homeAddress) || realText(draft?.homeAddress);
        // Pre-selected only when there is one campus; otherwise the student picks (no default campus).
        const onlyCampus = camps.length === 1 ? camps[0] : undefined;
        setForm({
          // Saved values only when real: old sample data ("+91 0000000000", "Campus Desk") is never put in a field.
          fullName: realText(s?.fullName) || realText(draft?.fullName) || realText(user.fullName),
          phone: realPhone(s?.phone) || realPhone(draft?.phone),
          studentIdCode: realText(s?.studentIdCode) || realText(draft?.studentIdCode) || emailStudentId(user.email),
          campusId: s?.campusId || draft?.campusId || cls?.campus_id || onlyCampus?.id || "",
          courseId: cls?.course_id || draft?.selectedCourseId || "",
          branchId: cls?.branch_id || draft?.selectedBranchId || "",
          specializationId: cls?.specialization_id || draft?.selectedSpecializationId || "",
          semester: cls ? String(semesterOf(cls) ?? "") : draft?.selectedYear || "",
          classId: cls ? cls.id : "",
          emergencyName: realText(s?.emergencyContact?.name) || realText(draft?.emergencyName),
          emergencyPhone: realPhone(s?.emergencyContact?.phone) || realPhone(draft?.emergencyPhone),
          home: lat != null && lng != null && Number.isFinite(Number(lat)) ? { latitude: Number(lat), longitude: Number(lng), address } : null,
          stopId: s?.primaryStopId || draft?.primaryStopId || "",
        });
        if (s?.primaryStopId || draft?.primaryStopId) userPickedStop.current = true;
        if (s?.id) setStudentId(s.id);
        if (isStoredPortrait(s?.photoUrl)) setPhoto({ url: s.photoUrl, preview: s.photoUrl });
        setReady(true);
      } catch {
        if (!cancelled) setLoadError("Could not load the form. Check your connection and reload.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ── Draft (survives refresh and tab sleep; the photo is never stored here) ─
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => {
      saveOnboardingDraft(userId, {
        activeStep: 1,
        fullName: form.fullName,
        phone: form.phone,
        studentIdCode: form.studentIdCode,
        campusId: form.campusId,
        selectedCourseId: form.courseId,
        selectedBranchId: form.branchId,
        selectedSpecializationId: form.specializationId,
        selectedYear: form.semester,
        selectedClassId: form.classId,
        emergencyName: form.emergencyName,
        emergencyPhone: form.emergencyPhone,
        homeAddress: form.home?.address,
        homeLat: form.home?.latitude,
        homeLng: form.home?.longitude,
        primaryStopId: form.stopId,
      });
    }, 400);
    return () => clearTimeout(t);
  }, [form, ready, userId]);

  // ── Pickup options for the home location ────────────────────────────────
  const homeLat = form.home?.latitude;
  const homeLng = form.home?.longitude;
  useEffect(() => {
    if (homeLat == null || homeLng == null) {
      setOptions([]);
      return;
    }
    const ctrl = new AbortController();
    setLoadingOptions(true);
    const q = new URLSearchParams({ lat: String(homeLat), lng: String(homeLng) });
    if (form.campusId) q.set("campusId", form.campusId);
    fetch(`/api/students/pickup-options?${q}`, { signal: ctrl.signal })
      .then((r) => r.json())
      .then((d) => {
        if (!d.success) throw new Error(d.error);
        const list: PickupOption[] = d.options || [];
        setOptions(list);
        setOutOfServiceArea(Boolean(d.outOfServiceArea));
        setForm((f) => {
          const keep = userPickedStop.current && list.some((o) => o.stopId === f.stopId && o.routeId);
          return keep ? f : { ...f, stopId: d.defaultStopId || "" };
        });
      })
      .catch((e) => {
        if (e?.name !== "AbortError") setOptions([]);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingOptions(false);
      });
    return () => ctrl.abort();
  }, [homeLat, homeLng, form.campusId]);

  const onHome = useCallback((h: HomeLocation) => {
    userPickedStop.current = false;
    setForm((f) => ({ ...f, home: h }));
  }, []);
  const onStop = useCallback((id: string) => {
    userPickedStop.current = true;
    setForm((f) => ({ ...f, stopId: id }));
  }, []);

  // ── Save ─────────────────────────────────────────────────────────────────
  const problems = formProblems(form);
  const formComplete = problems.details.length === 0 && problems.home.length === 0;
  const formKey = useMemo(() => JSON.stringify(form), [form]);
  const campus = campuses.find((c) => c.id === form.campusId) || null;

  const termsMissingMsg = "Accept the Terms and Conditions first (tick the box above Save and continue).";
  const save = async (): Promise<string | null> => {
    setError(null);
    if (!termsAccepted) {
      setError(termsMissingMsg);
      return null;
    }
    if (!termsVersion) {
      setError("Could not load the Terms and Conditions. Check your connection and reload.");
      return null;
    }
    if (!formComplete) {
      setShowErrors(true);
      setError(`Still needed: ${[...problems.details, ...problems.home].join(", ")}.`);
      return null;
    }
    if (savedKey === formKey && studentId) return studentId;
    const res = await fetch("/api/students/onboarding", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fullName: form.fullName,
        phone: form.phone,
        studentIdCode: form.studentIdCode,
        campusId: form.campusId,
        classId: form.classId,
        emergencyName: form.emergencyName,
        emergencyPhone: form.emergencyPhone,
        home: form.home,
        stopId: form.stopId,
        acceptTerms: true,
        termsVersion,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      if (data.code === "ALREADY_ACTIVE") router.replace("/portal");
      if (data.code === "TERMS_CHANGED") setTermsAccepted(false);
      setShowErrors(true);
      setError(data.error || "Could not save your details. Please try again.");
      return null;
    }
    setSavedKey(formKey);
    setStudentId(data.studentId);
    return data.studentId as string;
  };

  const openCamera = async (mode: CaptureMode, append = false) => {
    setCaptureAppend(append);
    setBusy("photo");
    try {
      if (await save()) setCapture(mode);
    } finally {
      setBusy(null);
    }
  };

  const faceIdMissing = faceIdRequired && !faceIdDone;

  const saveAndContinue = async () => {
    setBusy("save");
    try {
      const id = await save();
      if (!id) return;
      if (!photo) {
        setError("Take your pass photo first.");
        return;
      }
      if (faceIdMissing) {
        setError("Set up Face ID first (step 2). The bus door cameras use it to check you in.");
        return;
      }
      clearOnboardingDraft(userId);
      router.push("/portal/plan");
    } finally {
      setBusy(null);
    }
  };

  // ── Screens ──────────────────────────────────────────────────────────────
  if (!ready) {
    return (
      <div className="min-h-[100dvh] bg-background">
        {loadError ? (
          <div className="max-w-md mx-auto p-4 pt-16">
            <Alert
              tone="danger"
              title="Could not load the form"
              action={
                <Button variant="secondary" onClick={() => window.location.reload()}>
                  Reload
                </Button>
              }
            >
              {loadError}
            </Alert>
          </div>
        ) : (
          <div className="max-w-2xl mx-auto px-3 sm:px-6 py-4 space-y-4" aria-busy="true" aria-label="Loading the form">
            <Skeleton className="h-14" />
            <Skeleton className="h-80 rounded-2xl" />
            <Skeleton className="h-56 rounded-2xl" />
          </div>
        )}
      </div>
    );
  }

  const canContinue = termsAccepted && formComplete && Boolean(photo) && !faceIdMissing;
  const blockedReason = !formComplete
    ? `Still needed: ${[...problems.details, ...problems.home].join(", ")}.`
    : !photo
      ? "Take your pass photo first."
      : faceIdMissing
        ? "Set up Face ID first (step 2). The bus door cameras use it to check you in."
        : !termsAccepted
          ? termsMissingMsg
          : null;

  return (
    <div className="min-h-[100dvh] bg-background text-foreground pb-[calc(env(safe-area-inset-bottom)+8rem)]">
      <OnboardingHeader onBack={() => router.push("/portal")} />

      <div className="w-full max-w-2xl mx-auto px-3 sm:px-6 py-4 space-y-4">
        <DetailsSection form={form} set={set} campuses={campuses} academic={academic} showErrors={showErrors} />

        <HomePickupSection
          home={form.home}
          stopId={form.stopId}
          campus={campus}
          options={options}
          loadingOptions={loadingOptions}
          outOfServiceArea={outOfServiceArea}
          onHome={onHome}
          onStop={onStop}
          showErrors={showErrors}
        />

        <PhotoFaceIdSection
          photo={photo}
          faceIdRequired={faceIdRequired}
          faceIdPilot={faceIdPilot}
          faceIdDone={faceIdDone}
          consent={consent}
          onConsent={setConsent}
          busy={busy}
          capture={capture}
          extraLook={extraLook}
          openCamera={openCamera}
        />
      </div>

      {/* Sticky action bar */}
      <div className="fixed bottom-0 inset-x-0 z-30 bg-card/95 backdrop-blur border-t border-border">
        <div className="max-w-2xl mx-auto px-3 sm:px-6 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] space-y-2">
          {error ? (
            <p className="text-xs font-medium text-danger" role="alert">
              {error}
            </p>
          ) : blockedReason ? (
            <p className="text-xs text-muted-foreground">{blockedReason}</p>
          ) : null}
          <label className="flex items-start gap-3 min-h-[44px] cursor-pointer">
            <input
              type="checkbox"
              checked={termsAccepted}
              onChange={(e) => {
                setTermsAccepted(e.target.checked);
                if (e.target.checked && error === termsMissingMsg) setError(null);
              }}
              className="mt-0.5 w-5 h-5 accent-brand-600 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <span className="text-sm text-foreground">
              I agree to the{" "}
              <a href="/terms" target="_blank" rel="noreferrer" className="font-semibold text-brand-600 underline underline-offset-2">
                Terms and Conditions<span className="sr-only"> (opens in a new tab)</span>
              </a>{" "}
              and the{" "}
              <a href="/privacy/biometrics" target="_blank" rel="noreferrer" className="font-semibold text-brand-600 underline underline-offset-2">
                Face ID privacy notice<span className="sr-only"> (opens in a new tab)</span>
              </a>
              {faceIdRequired
                ? ", including that Face ID is required and is deleted only when I delete my account."
                : ", including that my Face ID, if I set it up, is deleted only when I delete my account."}
            </span>
          </label>
          <Button
            block
            size="lg"
            onClick={
              canContinue
                ? saveAndContinue
                : () => {
                    setShowErrors(true);
                    setError(blockedReason);
                  }
            }
            loading={busy === "save"}
            disabled={busy !== null}
            aria-disabled={!canContinue || undefined}
            className={!canContinue ? "opacity-60" : undefined}
          >
            Save and continue
          </Button>
        </div>
      </div>

      <LiveFaceCapture
        append={captureAppend}
        open={capture !== null}
        mode={capture ?? "photo"}
        onClose={() => setCapture(null)}
        onDone={({ photoUrl, preview, faceId }) => {
          if (photoUrl) setPhoto({ url: photoUrl, preview });
          if (faceId) {
            if (captureAppend) setExtraLook(true);
            setFaceIdDone(true);
          }
          setError(null);
        }}
      />
    </div>
  );
}

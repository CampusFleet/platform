"use client";

import React, { useState } from "react";
import Link from "next/link";
import { store } from "@/lib/client-store";
import { redirectIfSignedIn, replaceLocation } from "@/lib/client/auth-navigation";

import { Stop, Campus } from "@/lib/types";
import { ThemeToggle } from "@/components/common/ThemeToggle";
import { BusFront, ShieldCheck, CheckCircle2, ArrowRight, Sparkles, Navigation, Check } from "lucide-react";
import { Alert, Button, Field, Input, SearchableDropdown, Select, useToast } from "@/components/ui";
import { GoogleMark } from "@/components/auth/OtpInput";
import { OtpCodeStep } from "@/components/auth/OtpCodeStep";
import { authService } from "@/lib/auth-service";
import { calculateDistanceKm } from "@/lib/utils";

type Step = "LOGIN_FORM" | "EMAIL_OTP" | "ONBOARDING" | "SUCCESS";

const HEADINGS: Record<Step, { title: string; helper: string }> = {
  LOGIN_FORM: { title: "Sign in", helper: "Use Google or a code sent to your email." },
  EMAIL_OTP: { title: "Enter your code", helper: "Check your inbox for a 6-digit code." },
  ONBOARDING: { title: "Set up your profile", helper: "Tell us where you board the bus." },
  SUCCESS: { title: "You are signed in", helper: "Opening your dashboard…" },
};

/** Server-side placeholder name for new accounts; never shown as the user's real name. */
const PLACEHOLDER_NAME = "Student Commuter";

export default function LoginPage() {
  const toast = useToast();
  const [authStep, setAuthStep] = useState<Step>("LOGIN_FORM");
  const [email, setEmail] = useState("");
  const [codeSentAt, setCodeSentAt] = useState(0);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // New commuter onboarding state
  const [stops, setStops] = useState<Stop[]>(() => store.getStops());
  const [campuses, setCampuses] = useState<Campus[]>(() => store.getCampuses());
  const [onboardingName, setOnboardingName] = useState("");
  const [onboardingCampusId, setOnboardingCampusId] = useState<string>(() => (store.getCampuses().length === 1 ? store.getCampuses()[0].id : ""));
  const [homeLocation, setHomeLocation] = useState("");
  const [selectedStopId, setSelectedStopId] = useState("");
  const [detectedDistanceText, setDetectedDistanceText] = useState<string | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [pendingAuthUser, setPendingAuthUser] = useState<any>(null);
  const [recommendedStops, setRecommendedStops] = useState<any[]>([]);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; campus?: string; stop?: string }>({});

  // If already authenticated, redirect straight to assigned console
  // Also re-checked when the browser restores this page from the back/forward
  // cache, where neither middleware nor this mount effect would run again.
  React.useEffect(() => {
    const user = store.getCurrentUser();
    if (user) {
      replaceLocation(authService.getTargetRouteForRole(user.role));
      return;
    }
    void redirectIfSignedIn();
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void redirectIfSignedIn();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  // Keep stops and campuses in sync with the store. The campus is pre-selected only when there is
  // just one; the boarding stop is never pre-selected.
  React.useEffect(() => {
    const sync = () => {
      const latestCampuses = store.getCampuses();
      setStops(store.getStops());
      setCampuses(latestCampuses);
      if (latestCampuses.length > 0) {
        if (latestCampuses.length === 1) setOnboardingCampusId(prev => prev || latestCampuses[0].id);
      }
    };
    sync();
    return store.subscribe(sync);
  }, []);

  // Filter stops by selected campus
  const campusStops = React.useMemo(() => {
    if (!onboardingCampusId) return stops;
    const campus = campuses.find(c => c.id === onboardingCampusId);
    // A stop without a campus belongs to a campus within 60 km (same rule as onboarding, lib/students/pickup.ts).
    return stops.filter(st => {
      if (st.campusId) return st.campusId === onboardingCampusId;
      if (!campus || !Number.isFinite(campus.latitude) || !Number.isFinite(st.latitude)) return false;
      return calculateDistanceKm(campus.latitude, campus.longitude, st.latitude, st.longitude) <= 60;
    });
  }, [stops, onboardingCampusId, campuses]);

  // Drop a chosen stop that does not belong to the newly chosen campus.
  React.useEffect(() => {
    if (selectedStopId && !campusStops.some(st => st.id === selectedStopId)) {
      setSelectedStopId("");
      setDetectedDistanceText(null);
    }
  }, [campusStops, selectedStopId]);

  // Stops matching the typed home area (all campus stops when nothing matches)
  const filteredNearestStops = React.useMemo(() => {
    if (!homeLocation.trim()) {
      return campusStops;
    }
    const q = homeLocation.toLowerCase().trim();
    const matched = campusStops.filter(
      st =>
        st.name.toLowerCase().includes(q) ||
        st.landmark.toLowerCase().includes(q) ||
        st.code.toLowerCase().includes(q)
    );
    return matched.length > 0 ? matched : campusStops;
  }, [campusStops, homeLocation]);

  const stopOptions = React.useMemo(() => {
    const list = [...filteredNearestStops];
    const selected = campusStops.find(st => st.id === selectedStopId);
    if (selected && !list.some(st => st.id === selected.id)) list.unshift(selected);
    return list.map(st => ({
      value: st.id,
      label: `${st.name} (${st.code})`,
      sublabel: st.landmark || undefined,
    }));
  }, [filteredNearestStops, campusStops, selectedStopId]);

  const chooseStop = (id: string) => {
    setSelectedStopId(id);
    setFieldErrors(prev => ({ ...prev, stop: undefined }));
  };

  const handleDetectGPSLocation = () => {
    if (!navigator.geolocation) {
      toast("Location is not available in this browser. Type your area instead.", { tone: "error" });
      return;
    }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      pos => {
        setIsLocating(false);
        const { latitude, longitude } = pos.coords;
        if (campusStops.length === 0) return;

        const recs = store.recommendRoute(latitude, longitude, onboardingCampusId || undefined);
        setRecommendedStops(recs);

        const topPickStop = recs.length > 0 ? stops.find(s => s.id === recs[0].stopId) : undefined;
        if (topPickStop) {
          chooseStop(topPickStop.id);
          setHomeLocation(topPickStop.name.split("(")[0].trim());
          setDetectedDistanceText(`About ${recs[0].walkingDistanceKm} km walk from your location`);
        } else {
          toast("No stops found near you. Pick your stop from the list.", { tone: "info" });
        }
      },
      err => {
        setIsLocating(false);
        console.warn("GPS error:", err);
        toast("Could not get your location. Type your area or pick a stop from the list.", { tone: "error" });
      },
      { timeout: 8000 }
    );
  };

  const handleGoogleLogin = async () => {
    setIsGoogleLoading(true);
    setErrorMessage(null);

    try {
      const result = await authService.signInWithGoogle();
      if (!result.success) {
        setErrorMessage(result.message || "Google sign-in is unavailable. Use an email code instead.");
      }
      // If success, browser will redirect to Google consent / callback
    } catch (err: any) {
      console.warn("Auth exception:", err);
      setErrorMessage(err.message || "Sign-in failed. Try again.");
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || isSending) return;
    setIsSending(true);
    setErrorMessage(null);

    try {
      const res = await authService.sendOtp(email);
      if (res.success) {
        setCodeSentAt(Date.now());
        setAuthStep("EMAIL_OTP");
      } else {
        setErrorMessage(res.message);
      }
    } catch (err: any) {
      setErrorMessage(err.message || "Could not send the code. Try again.");
    } finally {
      setIsSending(false);
    }
  };

  /** Returns null on success, or the message to show under the code field. */
  const handleVerifyOtp = async (code: string): Promise<string | null> => {
    setErrorMessage(null);
    const res = await authService.verifyOtp(email, code);
    if (!res.success || !res.user) return res.message || "That code did not work. Try again.";

    const authUser = res.user;
    store.setCurrentUser(authUser);

    if (authUser.role !== "student") {
      setAuthStep("SUCCESS");
      setTimeout(() => replaceLocation(authService.getTargetRouteForRole(authUser.role)), 700);
      return null;
    }

    const realName = authUser.fullName && authUser.fullName !== PLACEHOLDER_NAME ? authUser.fullName : "";
    if (authUser.primaryStopId || (authUser.campus && realName)) {
      setAuthStep("SUCCESS");
      setTimeout(() => replaceLocation("/portal"), 700);
      return null;
    }

    // First-time student: collect name, campus and boarding stop
    setPendingAuthUser(authUser);
    setOnboardingName(realName);
    if (authUser.campusId) setOnboardingCampusId(authUser.campusId);
    setSelectedStopId("");
    setFieldErrors({});
    setAuthStep("ONBOARDING");
    return null;
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    const errors: typeof fieldErrors = {};
    if (!onboardingName.trim()) errors.name = "Enter your full name.";
    if (!onboardingCampusId) errors.campus = "Choose your campus.";
    if (!selectedStopId) errors.stop = "Choose the stop where you board.";
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setIsSaving(true);
    setErrorMessage(null);

    try {
      const chosenStop = stops.find(s => s.id === selectedStopId);
      const chosenCampus = campuses.find(c => c.id === onboardingCampusId);

      const res = await fetch("/api/auth/update-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: onboardingName.trim(),
          campusId: onboardingCampusId,
          campus: chosenCampus?.name || "",
          primaryStopId: selectedStopId,
        }),
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        setErrorMessage(
          res.status === 401
            ? "Your sign-in has expired. Use a different email or sign in again."
            : data?.error || "Could not save your profile. Try again."
        );
        return;
      }

      store.setCurrentUser({
        ...(pendingAuthUser || store.getCurrentUser()),
        fullName: onboardingName.trim(),
        campusId: onboardingCampusId,
        campus: chosenCampus?.name || "",
        primaryStopId: selectedStopId,
        primaryStopName: chosenStop?.name,
      });
      setAuthStep("SUCCESS");
      setTimeout(() => replaceLocation("/portal"), 700);
    } catch (err: any) {
      setErrorMessage(err?.message ? `Could not save your profile: ${err.message}` : "Could not save your profile. Check your connection and try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const heading = HEADINGS[authStep];

  return (
    <div className="min-h-dvh flex selection:bg-brand-500 selection:text-white bg-background">
      {/* Brand panel (desktop only) */}
      <div className="hidden lg:flex lg:w-1/2 bg-brand-900 flex-col justify-between p-12">
        <Link href="/" className="inline-flex items-center gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span aria-hidden className="w-12 h-12 rounded-2xl bg-brand-600 flex items-center justify-center text-white">
            <BusFront className="w-6 h-6" />
          </span>
          <span className="text-2xl font-bold text-white">
            Campus<span className="text-brand-300">Fleet</span>
          </span>
        </Link>

        <div className="space-y-4 max-w-md">
          <p className="text-4xl font-bold text-white leading-tight">
            Campus buses, <span className="text-brand-300">in one place.</span>
          </p>
          <p className="text-base text-brand-100">
            Passes, live bus tracking and trip tools for students, staff, crew and admins.
          </p>
          <p className="inline-flex items-center gap-2 text-sm text-brand-100">
            <ShieldCheck aria-hidden className="w-4 h-4" />
            Sign in with your institution account
          </p>
        </div>
      </div>

      {/* Sign-in flow */}
      <div className="flex-1 flex flex-col w-full lg:w-1/2 min-w-0">
        <header className="flex items-center justify-between gap-3 px-4 sm:px-6 h-16 min-w-0">
          <Link href="/" className="flex min-w-0 items-center gap-2 rounded-xl lg:invisible focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span aria-hidden className="w-9 h-9 shrink-0 rounded-xl bg-primary flex items-center justify-center text-primary-foreground">
              <BusFront className="w-5 h-5" />
            </span>
            <span className="hidden min-[340px]:block truncate text-lg font-bold text-foreground">
              Campus<span className="text-primary">Fleet</span>
            </span>
          </Link>
          <ThemeToggle />
        </header>

        <main id="main" className="flex-1 flex items-start sm:items-center justify-center px-4 py-6 sm:p-6 min-w-0">
          <div className="w-full max-w-md min-w-0 space-y-6">
            <div className="space-y-1">
              <h1 className="text-xl sm:text-2xl font-bold text-foreground">{heading.title}</h1>
              <p className="text-sm text-muted-foreground">{heading.helper}</p>
            </div>

            {errorMessage && <Alert tone="danger">{errorMessage}</Alert>}

            {/* Step 1: sign-in options */}
            {authStep === "LOGIN_FORM" && (
              <div className="space-y-5">
                <Button
                  variant="secondary"
                  block
                  size="lg"
                  onClick={handleGoogleLogin}
                  loading={isGoogleLoading}
                  disabled={isSending}
                >
                  {!isGoogleLoading && <GoogleMark className="w-5 h-5" />}
                  <span>Continue with Google</span>
                </Button>

                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="h-px flex-1 bg-border" aria-hidden />
                  <span>or use your institution email</span>
                  <span className="h-px flex-1 bg-border" aria-hidden />
                </div>

                <form onSubmit={handleSendOtp} className="space-y-4">
                  <Field label="Email address">
                    <Input
                      type="email"
                      name="email"
                      autoComplete="email"
                      inputMode="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      enterKeyHint="send"
                      required
                      placeholder="name@gehu.ac.in"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                    />
                  </Field>
                  <Button type="submit" block size="lg" loading={isSending} disabled={!email || isGoogleLoading}>
                    <span>{isSending ? "Sending code…" : "Send sign-in code"}</span>
                    {!isSending && <ArrowRight aria-hidden className="w-4 h-4" />}
                  </Button>
                </form>
              </div>
            )}

            {/* Step 2: email code */}
            {authStep === "EMAIL_OTP" && (
              <OtpCodeStep
                email={email}
                sentAt={codeSentAt}
                onVerify={handleVerifyOtp}
                onResend={() => authService.sendOtp(email)}
                onResent={setCodeSentAt}
                onChangeEmail={() => {
                  setErrorMessage(null);
                  setAuthStep("LOGIN_FORM");
                }}
              />
            )}

            {/* Step 3: name, campus and boarding stop */}
            {authStep === "ONBOARDING" && (
              <form onSubmit={handleCompleteOnboarding} className="space-y-5" noValidate>
                <Field label="Full name" required error={fieldErrors.name}>
                  <Input
                    type="text"
                    name="name"
                    autoComplete="name"
                    autoCapitalize="words"
                    enterKeyHint="next"
                    required
                    value={onboardingName}
                    onChange={e => {
                      setOnboardingName(e.target.value);
                      if (fieldErrors.name) setFieldErrors(prev => ({ ...prev, name: undefined }));
                    }}
                  />
                </Field>

                <Field label="Campus" required error={fieldErrors.campus}>
                  <Select
                    name="campus"
                    required
                    value={onboardingCampusId}
                    onChange={e => {
                      setOnboardingCampusId(e.target.value);
                      setRecommendedStops([]);
                      setFieldErrors(prev => ({ ...prev, campus: undefined }));
                    }}
                  >
                    <option value="" disabled>
                      {campuses.length === 0 ? "No campuses available" : "Choose your campus"}
                    </option>
                    {campuses.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </Field>

                <div className="space-y-2">
                  <Field label="Home area" hint="Type your area to narrow the stop list, or use your location.">
                    <Input
                      type="text"
                      name="home-area"
                      autoComplete="address-level3"
                      enterKeyHint="next"
                      placeholder="e.g. Mukhani, Lalkuan"
                      value={homeLocation}
                      onChange={e => {
                        setHomeLocation(e.target.value);
                        setDetectedDistanceText(null);
                      }}
                    />
                  </Field>
                  <Button variant="secondary" size="md" onClick={handleDetectGPSLocation} loading={isLocating}>
                    {!isLocating && <Navigation aria-hidden className="w-4 h-4" />}
                    <span>{isLocating ? "Finding you…" : "Use my location"}</span>
                  </Button>
                  {detectedDistanceText && (
                    <p role="status" className="text-xs font-medium text-success flex items-start gap-1">
                      <Check aria-hidden className="w-4 h-4 shrink-0" /> <span className="min-w-0">{detectedDistanceText}</span>
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  {recommendedStops.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-primary flex items-center gap-1">
                        <Sparkles aria-hidden className="w-4 h-4" /> Suggested stops
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {recommendedStops.slice(0, 2).map((rec: any) => {
                          const st = campusStops.find(s => s.id === rec.stopId);
                          if (!st) return null;
                          const isSelected = selectedStopId === st.id;
                          return (
                            <button
                              type="button"
                              key={st.id}
                              aria-pressed={isSelected}
                              onClick={() => chooseStop(st.id)}
                              className={`min-h-11 min-w-0 p-3 rounded-xl border text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                isSelected ? "bg-brand-50 dark:bg-brand-950 border-primary" : "bg-card border-border hover:bg-subtle"
                              }`}
                            >
                              <span className="flex items-center gap-1.5 font-semibold text-foreground min-w-0">
                                {isSelected && <Check aria-hidden className="w-4 h-4 shrink-0 text-primary" />}
                                <span className="truncate">{st.name}</span>
                              </span>
                              <span className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                                <span>About {rec.walkingDistanceKm} km walk</span>
                                <span>{rec.busCount} buses</span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <SearchableDropdown
                    label="Boarding stop"
                    required
                    value={selectedStopId}
                    onChange={val => chooseStop(val)}
                    placeholder={stopOptions.length === 0 ? "No stops for this campus yet" : "Choose your stop"}
                    searchPlaceholder="Search stops"
                    showAvatars={false}
                    disabled={stopOptions.length === 0}
                    options={stopOptions}
                  />
                  {fieldErrors.stop && (
                    <p role="alert" className="text-xs font-medium text-danger">
                      {fieldErrors.stop}
                    </p>
                  )}
                </div>

                <Button type="submit" block size="lg" loading={isSaving}>
                  <span>{isSaving ? "Saving…" : "Finish setup"}</span>
                  {!isSaving && <ArrowRight aria-hidden className="w-4 h-4" />}
                </Button>
              </form>
            )}

            {/* Step 4: done */}
            {authStep === "SUCCESS" && (
              <div role="status" className="text-center py-10">
                <div aria-hidden className="w-16 h-16 rounded-full bg-success-soft text-success flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <p className="sr-only">You are signed in. Opening your dashboard…</p>
              </div>
            )}
          </div>
        </main>

        <footer className="p-6 text-center space-y-1.5">
          <p className="text-xs text-muted-foreground">
            <Link href="/download" className="underline underline-offset-2 hover:text-foreground transition-colors">
              Get the CampusFleet app
            </Link>
          </p>
          <p className="text-xs text-muted-foreground">© {new Date().getFullYear()} CampusFleet</p>
        </footer>
      </div>
    </div>
  );
}

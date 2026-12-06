"use client";

import React, { useState } from "react";
import Link from "next/link";
import { store } from "@/lib/client-store";
import { redirectIfSignedIn, replaceLocation } from "@/lib/client/auth-navigation";

import { UserRole, Stop, Campus } from "@/lib/types";
import { ThemeToggle } from "@/components/common/ThemeToggle";
import BusLoadingScreen from "@/components/common/BusLoadingScreen";
import { BusFront, ShieldCheck, Mail, CheckCircle2, ArrowRight, Sparkles, Navigation, Check } from "lucide-react";
import { Alert, Button, Field, Input, useToast } from "@/components/ui";
import { GoogleMark, OtpInput } from "@/components/auth/OtpInput";
import { authService } from "@/lib/auth-service";
import { CustomDropdown } from "@/components/common/CustomDropdown";

export default function LoginPage() {
  const toast = useToast();
  const [authStep, setAuthStep] = useState<"LOGIN_FORM" | "EMAIL_OTP" | "ONBOARDING" | "SUCCESS">("LOGIN_FORM");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState<string[]>(["", "", "", "", "", ""]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // New Commuter Onboarding State
  const [stops, setStops] = useState<Stop[]>(store.getStops());
  const [campuses, setCampuses] = useState<Campus[]>(() => store.getCampuses());
  const [onboardingName, setOnboardingName] = useState("");
  const [onboardingCampusId, setOnboardingCampusId] = useState<string>(() => store.getPrimaryCampus()?.id || "");
  const [homeLocation, setHomeLocation] = useState("");
  const [selectedStopId, setSelectedStopId] = useState("");
  const [detectedDistanceText, setDetectedDistanceText] = useState<string | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [pendingAuthUser, setPendingAuthUser] = useState<any>(null);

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

  React.useEffect(() => {
    const initialStops = store.getStops();
    const initialCampuses = store.getCampuses();
    if (initialCampuses.length > 0) {
      setCampuses(initialCampuses);
      if (!onboardingCampusId) {
        setOnboardingCampusId(store.getPrimaryCampus()?.id || initialCampuses[0].id);
      }
    }
    if (initialStops.length > 0) {
      setStops(initialStops);
      const defaultStop = initialStops.find(s => s.name.includes("Laldant")) || initialStops[0];
      if (defaultStop) setSelectedStopId(defaultStop.id);
    }

    const unsub = store.subscribe(() => {
      const latestStops = store.getStops();
      const latestCampuses = store.getCampuses();
      setStops(latestStops);
      setCampuses(latestCampuses);
      if (latestCampuses.length > 0 && !onboardingCampusId) {
        setOnboardingCampusId(store.getPrimaryCampus()?.id || latestCampuses[0].id);
      }
      if (latestStops.length > 0 && !selectedStopId) {
        const defaultStop = latestStops.find(s => s.name.includes("Laldant")) || latestStops[0];
        if (defaultStop) setSelectedStopId(defaultStop.id);
      }
    });
    return unsub;
  }, [selectedStopId, onboardingCampusId]);

  // Filter stops by selected campus
  const campusStops = React.useMemo(() => {
    if (!onboardingCampusId) return stops;
    const campus = campuses.find(c => c.id === onboardingCampusId);
    return stops.filter(st => {
      if (st.campusId) return st.campusId === onboardingCampusId;
      if (campus && (st.code?.toLowerCase().includes(campus.code.toLowerCase()) || st.name.toLowerCase().includes(campus.name.toLowerCase()))) {
        return true;
      }
      return true;
    });
  }, [stops, onboardingCampusId, campuses]);

  // Compute nearest stops based on text filter or GPS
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

  const [recommendedStops, setRecommendedStops] = useState<any[]>([]);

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

        // Use Bellman-Ford + Dijkstra combined recommendation engine
        const recs = store.recommendRoute(latitude, longitude);
        setRecommendedStops(recs);

        if (recs.length > 0) {
          const topPickStop = stops.find(s => s.id === recs[0].stopId);
          if (topPickStop) {
            setSelectedStopId(topPickStop.id);
            setHomeLocation(topPickStop.name.split("(")[0].trim());
            setDetectedDistanceText(
              `Algorithm Match: ~${recs[0].walkingDistanceKm} km walk (${recs[0].busCount} bus options, ${topPickStop.name})`
            );
          }
        }
      },
      err => {
        setIsLocating(false);
        console.warn("GPS error:", err);
        const defaultStop = campusStops[0];
        if (defaultStop) setSelectedStopId(defaultStop.id);
      },
      { timeout: 8000 }
    );
  };

  const handleGoogleLogin = async () => {
    setIsLoading(true);
    setErrorMessage(null);

    try {
      // Try real Google OAuth
      const result = await authService.signInWithGoogle();
      if (!result.success) {
        setErrorMessage(result.message || "Google Sign-In is unavailable. Please sign in with Email OTP or Password.");
      }
      // If success, browser will redirect to Google consent / callback
    } catch (err: any) {
      console.warn("Auth exception:", err);
      setErrorMessage(err.message || "Authentication failed");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const res = await authService.sendOtp(email);
      if (res.success) {
        setAuthStep("EMAIL_OTP");
      } else {
        setErrorMessage(res.message);
      }
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to send verification code.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const enteredOtp = otp.join("");
    if (enteredOtp.length < 6) {
      setErrorMessage("Please enter the complete 6-digit code");
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const res = await authService.verifyOtp(email, enteredOtp);
      if (res.success && res.user) {
        const authUser = res.user;
        store.setCurrentUser(authUser);

        if (authUser.role === "admin") {
          setAuthStep("SUCCESS");
          setTimeout(() => replaceLocation("/admin"), 700);
        } else if (
          authUser.role === "driver" ||
          authUser.role === "conductor" ||
          authUser.role === "transport_admin" ||
          authUser.role === "transport_manager" ||
          authUser.role === "teacher"
        ) {
          setAuthStep("SUCCESS");
          setTimeout(() => replaceLocation(authService.getTargetRouteForRole(authUser.role)), 700);
        } else {
          // Student role
          if (
            authUser.primaryStopId ||
            (authUser.campus && authUser.fullName && authUser.fullName !== "Student Commuter")
          ) {
            setAuthStep("SUCCESS");
            setTimeout(() => replaceLocation("/portal"), 700);
          } else {
            // First time student commuter onboarding
            setPendingAuthUser(authUser);
            setOnboardingName(authUser.fullName || "Student Commuter");
            const defaultStop = stops.find(s => s.name.includes("Laldant")) || stops[0];
            if (defaultStop) setSelectedStopId(defaultStop.id);
            setAuthStep("ONBOARDING");
          }
        }
      } else {
        setErrorMessage(res.message);
      }
    } catch (err: any) {
      setErrorMessage(err.message || "Invalid passcode.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onboardingName.trim()) {
      setErrorMessage("Please enter your full name.");
      return;
    }
    if (!selectedStopId) {
      setErrorMessage("Please select your nearest boarding stop.");
      return;
    }

    setIsLoading(true);

    try {
      const chosenStop = stops.find(s => s.id === selectedStopId) || stops[0];
      const chosenCampus = campuses.find(c => c.id === onboardingCampusId) || store.getPrimaryCampus();
      const updatedUser = {
        ...(pendingAuthUser || store.getCurrentUser()),
        fullName: onboardingName.trim(),
        campusId: onboardingCampusId,
        campus: chosenCampus?.name || "",
        primaryStopId: selectedStopId,
        primaryStopName: chosenStop?.name,
      };

      store.setCurrentUser(updatedUser);

      // Persist profile to server
      try {
        await fetch("/api/auth/update-profile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fullName: updatedUser.fullName,
            campusId: onboardingCampusId,
            campus: chosenCampus?.name || "",
            primaryStopId: selectedStopId,
          }),
          credentials: "include",
        });
      } catch (err) {
        console.warn("Profile update notice:", err);
      }

      setAuthStep("SUCCESS");
      setTimeout(() => {
        replaceLocation("/portal");
      }, 700);
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to complete onboarding.");
    } finally {
      setIsLoading(false);
    }
  };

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

        <main id="main" className="flex-1 flex items-start sm:items-center justify-center px-4 py-6 sm:p-6">
          {isLoading && (
            <BusLoadingScreen
              fullScreen={true}
              message={
                authStep === "EMAIL_OTP"
                  ? "Checking your code…"
                  : authStep === "ONBOARDING"
                  ? "Saving your stop…"
                  : "Signing you in…"
              }
              subtitle="Graphic Era Hill University"
            />
          )}

          <div className="w-full max-w-md space-y-6">
            <div className="space-y-1">
              <h1 className="text-xl sm:text-2xl font-bold text-foreground">
                {authStep === "LOGIN_FORM" ? "Sign in" :
                 authStep === "EMAIL_OTP" ? "Enter your code" :
                 authStep === "ONBOARDING" ? "Set up your profile" : "Signed in"}
              </h1>
              <p className="text-sm text-muted-foreground">
                {authStep === "LOGIN_FORM" ? "Use Google or a code sent to your email." :
                 authStep === "EMAIL_OTP" ? "We sent a 6-digit code to your email." :
                 authStep === "ONBOARDING" ? "Tell us where you board the bus." : "Opening your dashboard…"}
              </p>
            </div>

            {errorMessage && <Alert tone="danger">{errorMessage}</Alert>}

            {/* Step 1: sign-in options */}
            {authStep === "LOGIN_FORM" && (
              <div className="space-y-5">
                <Button variant="secondary" block size="lg" onClick={handleGoogleLogin} disabled={isLoading}>
                  <GoogleMark className="w-5 h-5" />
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
                      required
                      placeholder="name@gehu.ac.in"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                    />
                  </Field>
                  <Button type="submit" block size="lg" disabled={isLoading || !email}>
                    <span>Send sign-in code</span>
                    <ArrowRight aria-hidden className="w-4 h-4" />
                  </Button>
                </form>
              </div>
            )}

            {/* Step 2: email code */}
            {authStep === "EMAIL_OTP" && (
              <form onSubmit={handleVerifyOtp} className="space-y-5">
                <div className="flex items-center gap-3 rounded-2xl bg-card border border-border p-3 min-w-0">
                  <span aria-hidden className="w-10 h-10 rounded-full bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center shrink-0">
                    <Mail className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">Code sent to</p>
                    <p className="text-sm font-semibold text-foreground truncate">{email}</p>
                  </div>
                </div>

                <OtpInput value={otp} onChange={setOtp} autoFocus hint="Paste the code or let your phone fill it in." />

                <div className="space-y-2">
                  <Button type="submit" block size="lg" disabled={isLoading}>
                    {isLoading ? "Verifying…" : "Verify and continue"}
                  </Button>
                  <Button variant="ghost" block onClick={() => setAuthStep("LOGIN_FORM")}>
                    Use a different email
                  </Button>
                </div>
              </form>
            )}

            {/* Step 3: name, campus and boarding stop */}
            {authStep === "ONBOARDING" && (
              <form onSubmit={handleCompleteOnboarding} className="space-y-5">
                <Field label="Full name" required>
                  <Input
                    type="text"
                    name="name"
                    autoComplete="name"
                    required
                    value={onboardingName}
                    onChange={e => setOnboardingName(e.target.value)}
                  />
                </Field>

                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-foreground">Campus</span>
                  <CustomDropdown
                    value={onboardingCampusId}
                    onChange={val => setOnboardingCampusId(val)}
                    placeholder="Select campus"
                    options={campuses.map(c => ({
                      value: c.id,
                      label: `${c.name}${c.isPrimary ? " (main campus)" : ""}`,
                    }))}
                  />
                </div>

                <div className="space-y-2">
                  <Field label="Home area" hint={detectedDistanceText ? undefined : "Type your area to filter stops, or use your location."}>
                    <Input
                      type="text"
                      name="home-area"
                      autoComplete="address-level3"
                      placeholder="e.g. Laldant, Mukhani, Lalkuan"
                      value={homeLocation}
                      onChange={e => {
                        setHomeLocation(e.target.value);
                        setDetectedDistanceText(null);
                      }}
                    />
                  </Field>
                  <Button variant="secondary" size="md" onClick={handleDetectGPSLocation} loading={isLocating}>
                    <Navigation aria-hidden className="w-4 h-4" />
                    <span>{isLocating ? "Finding you…" : "Use my location"}</span>
                  </Button>
                  {detectedDistanceText && (
                    <p role="status" className="text-xs font-medium text-success flex items-start gap-1">
                      <Check aria-hidden className="w-4 h-4 shrink-0" /> <span className="min-w-0">{detectedDistanceText}</span>
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <span className="block text-xs font-medium text-foreground">Boarding stop</span>

                  {recommendedStops.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-primary flex items-center gap-1">
                        <Sparkles aria-hidden className="w-4 h-4" /> Suggested stops
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {recommendedStops.slice(0, 2).map((rec: any) => {
                          const st = stops.find(s => s.id === rec.stopId);
                          if (!st) return null;
                          const isSelected = selectedStopId === st.id;
                          return (
                            <button
                              type="button"
                              key={st.id}
                              aria-pressed={isSelected}
                              onClick={() => setSelectedStopId(st.id)}
                              className={`min-h-11 p-3 rounded-xl border text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                isSelected ? "bg-brand-50 dark:bg-brand-950 border-primary" : "bg-card border-border hover:bg-subtle"
                              }`}
                            >
                              <span className="flex items-center gap-1.5 font-semibold text-foreground min-w-0">
                                {isSelected && <Check aria-hidden className="w-4 h-4 shrink-0 text-primary" />}
                                <span className="truncate">{st.name}</span>
                              </span>
                              <span className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                                <span>~{rec.walkingDistanceKm} km walk</span>
                                <span>{rec.busCount} buses</span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <CustomDropdown
                    value={selectedStopId}
                    onChange={val => setSelectedStopId(val)}
                    placeholder="Select your nearest stop"
                    options={filteredNearestStops.map(st => ({
                      value: st.id,
                      label: `${st.name} (${st.code})`,
                      sublabel: st.landmark || undefined,
                    }))}
                  />
                </div>

                <Button type="submit" block size="lg" disabled={isLoading}>
                  <span>{isLoading ? "Saving…" : "Finish setup"}</span>
                  {!isLoading && <ArrowRight aria-hidden className="w-4 h-4" />}
                </Button>
              </form>
            )}

            {/* Step 4: done */}
            {authStep === "SUCCESS" && (
              <div role="status" className="text-center py-10 space-y-3">
                <div aria-hidden className="w-16 h-16 rounded-full bg-success-soft text-success flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <p className="text-base font-semibold text-foreground">You are signed in</p>
                <p className="text-sm text-muted-foreground">Opening your dashboard…</p>
              </div>
            )}
          </div>
        </main>

        <footer className="p-6 text-center">
          <p className="text-xs text-muted-foreground">© {new Date().getFullYear()} CampusFleet</p>
        </footer>
      </div>
    </div>
  );
}

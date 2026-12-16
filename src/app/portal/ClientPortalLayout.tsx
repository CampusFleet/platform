"use client";

import React, { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { store } from "@/lib/client-store";
import { authService } from "@/lib/auth-service";
import { useTranslation } from "@/components/common/LanguageProvider";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { MobileBottomNav } from "@/components/common/MobileBottomNav";
import { SOSModal } from "@/components/common/SOSModal";
import { AuthModal } from "@/components/auth/AuthModal";
import { isStudentSubscriptionActive } from "@/lib/subscription-utils";
import { BusFront, QrCode, CreditCard, Wallet, ListChecks, ArrowRight, ShieldAlert, Radio, PhoneCall, MessageSquare, Settings as SettingsIcon } from "lucide-react";
import { Card, Skeleton } from "@/components/ui";
import BusDepartureAlertModal from "@/components/portal/BusDepartureAlertModal";
import RollCallSheet from "@/components/portal/RollCallSheet";
import { StudentCrewSheet } from "@/components/portal/StudentCrewSheet";
import { isAdminRole } from "@/lib/security/roles";
import { studentLandingPath } from "@/lib/students/landing";
import { roamingDelayMs } from "@/lib/client/polling";

export default function ClientPortalLayout({
  children,
  initialIsSubscribed,
  initialPhotoUrl,
  initialProfileDone = false,
  initialWalletEnabled = false,
}: {
  children: React.ReactNode;
  initialIsSubscribed: boolean;
  initialPhotoUrl?: string | null;
  /** Onboarding details saved (server, getStudentAccess). */
  initialProfileDone?: boolean;
  /** Rides are paid from the wallet (pay per trip). */
  /** The campus offers pay per trip: "Wallet" in the menu next to "Pass & Fees". */
  initialWalletEnabled?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useTranslation();
  const [currentUser, setCurrentUser] = useState(store.getCurrentUser());
  const [students, setStudents] = useState(store.getStudents());
  const [isSOSOpen, setIsSOSOpen] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isStoreReady, setIsStoreReady] = useState(store.isReady());
  const [departureAlertData, setDepartureAlertData] = useState<{
    activeAlert: any;
    studentBooking: any;
    trip: any;
    bus: any;
  } | null>(null);
  const [isContactCrewOpen, setIsContactCrewOpen] = useState(false);
  // An open roll call replaces the old departure alarm modal (the conductor's alarm now starts a roll call).
  const [rollCallActive, setRollCallActive] = useState(false);

  // ── Sticky Subscription Guard ──────────────────────────────────────
  // Once we confirm subscription is active, we NEVER downgrade it to
  // inactive due to a transient sync/re-render. This prevents the
  // "flicker to /payments" bug caused by the store briefly having an
  // empty students array during re-sync.

  useEffect(() => {
    const unsub = store.subscribe(() => {
      setCurrentUser(store.getCurrentUser());
      setStudents(store.getStudents());
      setIsStoreReady(store.isReady());
    });
    return unsub;
  }, []);

  // Strict Access Guard: Student portal can only be seen by enrolled students or admins
  const isAuthorizedStudent = !currentUser || currentUser.role === "student" || isAdminRole(currentUser.role);

  useEffect(() => {
    if (currentUser && currentUser.role && currentUser.role !== "student" && !isAdminRole(currentUser.role)) {
      const destination = authService.getTargetRouteForRole(currentUser.role);
      router.replace(destination);
    }
  }, [currentUser, router]);

  const activeStudent = currentUser
    ? students.find(
        s =>
          (currentUser.studentId && s.id === currentUser.studentId) ||
          s.userId === currentUser.id ||
          s.id === currentUser.id ||
          s.email?.toLowerCase() === currentUser.email?.toLowerCase()
      ) || null
    : null;

  const isStudent = currentUser?.role === "student";
  // Single source of truth: the server layout (getStudentAccess). The client never second-guesses it,
  // which is what used to make /portal and /portal/onboarding redirect into each other.
  const isSubscriptionActive = initialIsSubscribed || isAdminRole(currentUser?.role);

  const hasCompleteProfile = Boolean(activeStudent?.phone && activeStudent.phone.trim() !== "");

  // ── Bus Departure Recall Siren Listener ────────────────────────────
  // Adaptive jittered polling for this student's active departure alert:
  // 25–30 s while CONFIRMED/ROAMING on an active trip; 60–90 s when no active booking,
  // ONBOARD_CONFIRMED, or trip COMPLETED/CANCELLED. Paused while hidden, offline, or roll call is open.
  const lastRoamingCheckRef = useRef(0);
  const roamingStateRef = useRef<{
    hasActiveBooking: boolean;
    tripStatus?: string | null;
    roamingStatus?: string | null;
  }>({ hasActiveBooking: false });
  useEffect(() => {
    if (!activeStudent?.id || rollCallActive) return;

    let isMounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const RESUME_COOLDOWN_MS = 5_000;
    const isOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;
    const isVisible = () => typeof document === "undefined" || document.visibilityState === "visible";

    const checkDepartureAlert = async () => {
      if (!isOnline() || !isVisible()) return;
      lastRoamingCheckRef.current = Date.now();
      try {
        const res = await fetch(`/api/boarding/roaming?studentId=${activeStudent.id}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!isMounted) return;

        if (!data.studentBooking) {
          roamingStateRef.current = { hasActiveBooking: false };
          setDepartureAlertData(null);
          return;
        }

        roamingStateRef.current = {
          hasActiveBooking: true,
          tripStatus: data.trip?.status ?? null,
          roamingStatus: data.studentBooking.roamingStatus ?? null,
        };

        if (data.activeAlert) {
          const isConfirmed = data.studentBooking.roamingStatus === "ONBOARD_CONFIRMED";
          if (!isConfirmed) {
            setDepartureAlertData({
              activeAlert: data.activeAlert,
              studentBooking: data.studentBooking,
              trip: data.trip,
              bus: data.trip
                ? {
                    id: data.trip.busId,
                    busNumber: data.trip.busNumber,
                    registrationNo: data.trip.registrationNo,
                    capacity: data.trip.capacity,
                  }
                : null,
            });
          } else {
            setDepartureAlertData(null);
          }
        } else {
          setDepartureAlertData(null);
        }
      } catch {
        // Silently catch background poll hiccups
      }
    };

    const scheduleNext = () => {
      if (!isMounted) return;
      if (timer) clearTimeout(timer);
      if (!isOnline()) return;
      timer = setTimeout(async () => {
        if (isVisible() && isOnline()) {
          await checkDepartureAlert();
        }
        scheduleNext();
      }, roamingDelayMs(roamingStateRef.current));
    };

    const onVisible = () => {
      if (isVisible() && isOnline() && Date.now() - lastRoamingCheckRef.current >= RESUME_COOLDOWN_MS) {
        if (timer) clearTimeout(timer);
        void checkDepartureAlert().finally(scheduleNext);
      }
    };
    const onOnline = () => {
      if (timer) clearTimeout(timer);
      if (isVisible()) void checkDepartureAlert().finally(scheduleNext);
      else scheduleNext();
    };
    const onOffline = () => {
      if (timer) clearTimeout(timer);
    };

    if (isVisible() && isOnline() && Date.now() - lastRoamingCheckRef.current >= RESUME_COOLDOWN_MS) {
      void checkDepartureAlert().finally(scheduleNext);
    } else {
      scheduleNext();
    }
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      isMounted = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [activeStudent?.id, rollCallActive]);
  
  const isOnboardingPage = Boolean(pathname?.startsWith("/portal/onboarding"));
  const isPaymentPage = Boolean(pathname?.startsWith("/portal/payments"));
  // Plan choice and wallet stay open before the student can ride (that is where they get access).
  const isPlanPage = Boolean(pathname?.startsWith("/portal/plan") || pathname?.startsWith("/portal/wallet"));
  // "How it works" stays open before the pass is active (it explains activation).
  const isHelpPage = Boolean(pathname?.startsWith("/portal/help"));
  
  // Only block access if the server definitively said they are NOT subscribed!
  const isAccessBlocked = isStudent && !isSubscriptionActive && !isPaymentPage && !isOnboardingPage && !isHelpPage && !isPlanPage;
  const landing = studentLandingPath({ profileDone: initialProfileDone, hasAccess: false });

  // Students who cannot ride yet go to onboarding (details) or the plan choice (one redirect, from the server's answer).
  useEffect(() => {
    if (isAccessBlocked) router.replace(landing);
  }, [isAccessBlocked, landing, router]);

  if (currentUser && !isAuthorizedStudent) {
    const role = currentUser.role;
    const targetRoute = authService.getTargetRouteForRole(role);
    const roleTitle = role ? role.charAt(0).toUpperCase() + role.slice(1).toLowerCase().replace(/_/g, " ") : "staff";

    return (
      <div className="min-h-[100dvh] bg-background text-foreground flex items-center justify-center p-4">
        <Card className="max-w-md w-full text-center space-y-3">
          <div aria-hidden className="w-12 h-12 rounded-2xl bg-warning-soft text-warning flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-foreground">This portal is for students</h1>
          <p className="text-sm text-muted-foreground">
            You are signed in as <strong className="font-semibold text-foreground">{currentUser.fullName || "your account"}</strong> ({roleTitle}). Open your own portal instead.
          </p>
          <Link
            href={targetRoute}
            className="inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            Go to my portal <ArrowRight aria-hidden className="w-4 h-4" />
          </Link>
        </Card>
      </div>
    );
  }

  if (!isStoreReady) {
    return (
      <div className="min-h-[100dvh] bg-background p-4" aria-busy="true" aria-label="Loading">
        <div className="max-w-screen-sm mx-auto space-y-4 pt-16">
          <Skeleton className="h-56 rounded-2xl" />
          <Skeleton className="h-14 rounded-2xl" />
          <Skeleton className="h-14 rounded-2xl" />
        </div>
      </div>
    );
  }

  // Removed blocking loading screen to reveal the underlying UI instantly!

  // Dynamic Navigation Links:
  const isRadarPage = pathname === "/portal/radar" || pathname === "/portal/tracker";

  // Dynamic Navigation Links:
  // 1. Cannot ride yet: only "Your details" (onboarding) or "Plan", and Settings
  // 2. If Paid & Active: Show Commute Cockpit, Live Radar, Seat Booking, Digital Pass
  const navLinks = isSubscriptionActive
    ? [
        { href: "/portal", label: "My Commute", icon: BusFront, requiresPayment: false },
        { href: "/portal/qr", label: "Boarding", icon: QrCode, requiresPayment: false },
        { href: "/portal/radar", label: "Radar", icon: Radio, requiresPayment: false },
        { href: "/chat", label: "Chat", icon: MessageSquare, requiresPayment: false },
        { href: "/portal/payments", label: "Pass & Fees", icon: CreditCard, requiresPayment: false },
        ...(initialWalletEnabled ? [{ href: "/portal/wallet", label: "Wallet", icon: Wallet, requiresPayment: false }] : []),
        { href: "/portal/plan", label: "Plan", icon: ListChecks, requiresPayment: false },
        { href: "/portal/settings", label: "Settings", icon: SettingsIcon, requiresPayment: false },
      ]
    : [
        initialProfileDone
          ? { href: "/portal/plan", label: "Plan", icon: ListChecks, requiresPayment: false }
          : { href: "/portal/onboarding", label: "Your details", icon: CreditCard, requiresPayment: false },
        { href: "/portal/settings", label: "Settings", icon: SettingsIcon, requiresPayment: false },
      ];

  const processedNavLinks = navLinks.map(link => ({
    ...link,
    isLocked: false,
  }));

  const layoutContent = (
    <div className={`min-h-[100dvh] bg-background text-foreground flex flex-col overflow-x-clip ${
      isRadarPage ? "h-[100dvh] pb-0 md:pb-0 overflow-hidden" : isOnboardingPage ? "pb-0 md:pb-6" : "pb-16 md:pb-6"
    }`}>
      {/* Zero-Overflow Unified Header with Vertical Slide-Down Command Panel */}
      <UnifiedAppHeader
        role="student"
        portalTitle="CampusFleet"
        portalSubtitle={activeStudent ? (activeStudent.campus || store.getStudentPrimaryCampus(activeStudent)?.name || "Campus not set") : "Student & Mobility Portal"}
        navLinks={processedNavLinks}
        userPhotoUrl={initialPhotoUrl}
        showSOS={true}
        onOpenSOS={() => setIsSOSOpen(true)}
        serviceActions={[
          { id: "crew", label: "Call crew", hint: "Your bus driver and conductor", icon: PhoneCall, onClick: () => setIsContactCrewOpen(true) },
        ]}
        mobilePrimaryAction={
          isSubscriptionActive
              ? {
                  label: "My Commute Hub",
                  href: "/portal",
                  subtitle: "Book seats, view pass & track buses",
                  icon: BusFront,
                }
            : initialProfileDone
              ? {
                  label: "Choose how to pay",
                  href: "/portal/plan",
                  subtitle: "Semester pass or pay per trip",
                  icon: ListChecks,
                }
              : {
                  label: "Add your details",
                  href: "/portal/onboarding",
                  subtitle: "Home address, pickup stop and photo",
                  icon: CreditCard,
                }
        }
      />

      {/* Main Content Container with Top-to-Down Progressive Flow */}
      <main id="main" tabIndex={-1} className={`flex-1 w-full mx-auto focus:outline-none ${
        isRadarPage 
          ? "p-0 max-w-none h-[calc(100dvh-3.25rem-env(safe-area-inset-top))] sm:h-[calc(100dvh-3.5rem-env(safe-area-inset-top))] lg:h-[calc(100dvh-4rem-env(safe-area-inset-top))] relative overflow-hidden"
          : isOnboardingPage
          ? "p-0 sm:p-6 lg:p-8 max-w-5xl"
          : "max-w-7xl px-3 py-4 sm:p-6 lg:p-8 space-y-6 pb-[calc(env(safe-area-inset-bottom)+6rem)] md:pb-12"
      }`}>
        {isAccessBlocked ? (
          <div className="flex flex-col items-center justify-center min-h-[60dvh] gap-3" role="status">
            <span aria-hidden className="w-6 h-6 rounded-full border-2 border-primary border-t-transparent animate-spin" />
            <p className="text-sm text-muted-foreground">{initialProfileDone ? "Opening your plan…" : "Opening your details…"}</p>
          </div>
        ) : (
          children
        )}
      </main>

      {/* Modern Floating Bottom Navigation Bar for Mobile Commuters */}
      <MobileBottomNav isPaymentApproved={isSubscriptionActive} walletEnabled={initialWalletEnabled} />

      {/* SOS Modal */}
      <SOSModal
        isOpen={isSOSOpen}
        onClose={() => setIsSOSOpen(false)}
        studentId={activeStudent?.id || currentUser?.id || ""}
      />

      {/* Auth Modal */}
      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        initialRole="student"
      />

      {/* Global Campus Bus Departure Alert Siren & Takeover Modal */}
      {/* Pre-departure roll call: "Are you in the bus?" (push-first + adaptive jittered polling) */}
      <RollCallSheet enabled={isStudent && isSubscriptionActive} onActiveChange={setRollCallActive} />
      {departureAlertData?.activeAlert && !rollCallActive && (
        <BusDepartureAlertModal
          booking={departureAlertData.studentBooking}
          trip={departureAlertData.trip}
          bus={departureAlertData.bus}
          activeAlert={departureAlertData.activeAlert}
          onStatusChange={(newStatus) => {
            if (newStatus === "ONBOARD_CONFIRMED") {
              roamingStateRef.current = { ...roamingStateRef.current, roamingStatus: "ONBOARD_CONFIRMED" };
              setDepartureAlertData(null);
            }
          }}
        />
      )}
      {/* Contact the crew of the student's own bus */}
      <StudentCrewSheet open={isContactCrewOpen} onClose={() => setIsContactCrewOpen(false)} />
      {/* One-time "How it works" welcome after the first sign-in (students only) */}
    </div>
  );

  return layoutContent;
}

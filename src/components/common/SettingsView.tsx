"use client";

import React, { useState, useEffect, useMemo } from "react";
import { usePathname } from "next/navigation";
import { store } from "@/lib/client-store";
import { Users, BusFront, QrCode, Settings as SettingsIcon, Radio, CreditCard, MessageSquare } from "lucide-react";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { MobileBottomNav } from "@/components/common/MobileBottomNav";
import { UserRole } from "@/lib/types";
import { PageHeader, cn, useToast } from "@/components/ui";

import { StaffPayoutCredentialsCard } from "@/components/common/StaffPayoutCredentialsCard";
import { HomeStopSettings } from "@/components/portal/HomeStopSettings";
import { SeatPreferencesSettings } from "@/components/portal/SeatPreferencesSettings";
import { ShiftPreferencesSettings } from "@/components/portal/ShiftPreferencesSettings";
import { FaceIdSettingsCard } from "@/components/portal/FaceIdSettingsCard";
import { TeacherBusSettings } from "@/components/teacher/TeacherBusSettings";

import { ProfileSection, type AcademicData, type ProfileFormState } from "./settings/ProfileSection";
import { AppearanceSection } from "./settings/AppearanceSection";
import { NotificationsSection } from "./settings/NotificationsSection";
import { PrivacySection } from "./settings/PrivacySection";
import { DataSection } from "./settings/DataSection";
import { DangerZoneSection } from "./settings/DangerZoneSection";
import { useAutoTour } from "@/components/tour/TourProvider";
import { SETTINGS_INSTALL_TOUR_ID, settingsInstallTourSteps } from "@/lib/tours/settings";
import { STUDENT_SETTINGS_TOUR_ID } from "@/lib/tours/student";

const EMPTY_PROFILE: ProfileFormState = {
  fullName: "",
  phone: "",
  photoUrl: "",
  studentIdCode: "",
  department: "",
  semester: "",
  section: "",
  classId: "",
  className: "",
  emergencyContactName: "",
  emergencyContactPhone: "",
  employeeCode: "",
  category: "",
  licenseNo: "",
};

/**
 * Settings page shared by every portal. Sections live in ./settings/*.tsx; this file owns the
 * role detection, the profile form state and its save call.
 * `children`: extra portal sections (e.g. the transport admin's "Student trust score"), shown before Appearance.
 */
export function SettingsView({ children }: { children?: React.ReactNode } = {}) {
  const pathname = usePathname();
  const toast = useToast();
  const [currentUser, setCurrentUser] = useState(store.getCurrentUser());

  const isEnclosedInPortalLayout = useMemo(() => {
    return (
      pathname.startsWith("/portal") ||
      pathname.startsWith("/admin") ||
      pathname.startsWith("/transport-admin") ||
      pathname.startsWith("/transport-manager") ||
      pathname.startsWith("/conductor") ||
      pathname.startsWith("/super-admin") ||
      pathname.startsWith("/engineer") ||
      pathname.startsWith("/developer")
    );
  }, [pathname]);

  const detectedRole: UserRole = useMemo(() => {
    if (pathname.startsWith("/teacher")) return "teacher";
    if (pathname.startsWith("/conductor")) return "conductor";
    if (pathname.startsWith("/driver")) return "driver";
    if (pathname.startsWith("/transport-admin")) return "transport_admin";
    if (pathname.startsWith("/transport-manager")) return "transport_manager";
    if (pathname.startsWith("/admin")) return "admin";
    if (pathname.startsWith("/super-admin")) return "super_admin";
    if (pathname.startsWith("/engineer")) return "transport_engineer";
    if (pathname.startsWith("/developer")) return "developer";
    return ((currentUser as any)?.role as UserRole) || "student";
  }, [pathname, currentUser]);

  const settingsNavLinks = useMemo(() => {
    if (detectedRole === "teacher") {
      return [
        { href: "/teacher", label: "Class Attendance" },
        { href: "/teacher?tab=my_commute", label: "My Commute" },
        { href: "/teacher/settings", label: "Commute Settings" },
      ];
    }
    if (detectedRole === "conductor") {
      return [
        { href: "/conductor/scanner", label: "Scanner" },
        { href: "/conductor/manifest", label: "Manifest" },
        { href: "/conductor/settings", label: "Settings" },
      ];
    }
    if (detectedRole === "driver") {
      return [
        { href: "/driver", label: "HUD Console" },
        { href: "/driver/settings", label: "Settings" },
      ];
    }
    return [
      { href: "/portal", label: "My Commute" },
      { href: "/portal/qr", label: "QR Connect" },
      { href: "/portal/radar", label: "Radar" },
      { href: "/chat", label: "Chat" },
      { href: "/portal/payments", label: "Pass & Fees" },
      { href: "/portal/settings", label: "Settings" },
    ];
  }, [detectedRole]);

  const mobileBottomNavItems = useMemo(() => {
    if (detectedRole === "teacher") {
      return [
        { href: "/teacher", label: "Class Attendance", icon: Users },
        { href: "/teacher?tab=my_commute", label: "My Commute", icon: BusFront, highlight: true },
        { href: "/teacher/settings", label: "Settings", icon: SettingsIcon, active: true },
      ];
    }
    if (detectedRole === "conductor") {
      return [
        { href: "/conductor/scanner", label: "Scanner", icon: QrCode },
        { href: "/conductor/manifest", label: "Manifest", icon: Users },
        { href: "/conductor/settings", label: "Settings", icon: SettingsIcon, active: true },
      ];
    }
    if (detectedRole === "driver") {
      return [
        { href: "/driver", label: "HUD", icon: BusFront },
        { href: "/driver/settings", label: "Settings", icon: SettingsIcon, active: true },
      ];
    }
    return [
      { href: "/portal", label: "My Commute", icon: BusFront },
      { href: "/portal/qr", label: "QR Connect", icon: QrCode },
      { href: "/portal/radar", label: "Radar", icon: Radio },
      { href: "/chat", label: "Chat", icon: MessageSquare },
      { href: "/portal/payments", label: "Pass & Fees", icon: CreditCard },
      { href: "/portal/settings", label: "Settings", icon: SettingsIcon, active: true },
    ];
  }, [detectedRole]);

  const [mounted, setMounted] = useState(false);
  const [classesList, setClassesList] = useState<any[]>([]);

  const [isSaving, setIsSaving] = useState(false);
  const [isSavedRecently, setIsSavedRecently] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [profileForm, setProfileForm] = useState<ProfileFormState>(EMPTY_PROFILE);

  const [academicData, setAcademicData] = useState<AcademicData>({ courses: [], branches: [], specializations: [], sections: [], classes: [] });

  const [selectedCourseId, setSelectedCourseId] = useState("");
  const [selectedBranchId, setSelectedBranchId] = useState("");
  const [selectedSpecializationId, setSelectedSpecializationId] = useState("");

  const isStudent = (currentUser as any)?.role === "student" || (currentUser as any)?.role === "portal" || !currentUser?.role;
  const isTeacherRole = (currentUser as any)?.role === "teacher" || (currentUser as any)?.role === "faculty";
  const isCommuter = isStudent || (currentUser as any)?.role === "teacher" || (currentUser as any)?.role === "faculty" || (currentUser as any)?.role === "staff";
  const installTourReady = useInstallTourReady(mounted, isStudent);
  useAutoTour(SETTINGS_INSTALL_TOUR_ID, settingsInstallTourSteps, installTourReady);

  // Bus switch / transfer requests (loaded for commuters; kept from the previous version).
  const [, setSwitchRequests] = useState<any[]>([]);

  useEffect(() => {
    const initializeForm = () => {
      const user = store.getCurrentUser();
      if (!user) return;
      setCurrentUser(user);

      const activeStudent = store.getStudents().find((s) => s.userId === user.id || s.id === user.id);
      const activeStaff = store.getStaff().find((s) => s.userId === user.id || s.id === user.id);

      const rawSection = activeStudent?.className
        ? activeStudent.className.match(/\(([^)]+)\)/)?.[1] || activeStudent.className.split("-").pop()?.trim() || ""
        : "";

      setProfileForm({
        fullName: activeStudent?.fullName || activeStaff?.fullName || user.fullName || "",
        phone: activeStudent?.phone || activeStaff?.phone || (user as any).phone || "",
        photoUrl: activeStudent?.photoUrl || (activeStaff as any)?.photoUrl || user.avatarUrl || "",
        studentIdCode: activeStudent?.studentIdCode || "",
        department: activeStudent?.department || "",
        semester: activeStudent?.semester || "",
        section: rawSection,
        classId: activeStudent?.classId || "",
        className: activeStudent?.className || "",
        emergencyContactName: activeStudent?.emergencyContact?.name || "",
        emergencyContactPhone: activeStudent?.emergencyContact?.phone || "",
        employeeCode: activeStaff?.employeeCode || "",
        category: activeStaff?.category || "",
        licenseNo: activeStaff?.licenseNo || "",
      });
    };

    setMounted(true);
    initializeForm();

    const unsub = store.subscribe(() => {
      initializeForm();
    });
    return unsub;
  }, []);

  useEffect(() => {
    fetch("/api/academic/cascade")
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          setAcademicData(data);
          setClassesList(data.classes || []);

          setProfileForm((prev) => {
            const activeClassId = prev.classId;
            const matched = (data.classes || []).find((c: any) => c.id === activeClassId);
            if (matched) {
              if (matched.course_id) setSelectedCourseId(matched.course_id);
              if (matched.branch_id) setSelectedBranchId(matched.branch_id);
              if (matched.specialization_id) setSelectedSpecializationId(matched.specialization_id);
              return {
                ...prev,
                department: matched.branch_name || matched.course_name || matched.department || prev.department,
                semester: matched.semester || prev.semester,
                section: matched.section || prev.section,
                className: matched.name || prev.className,
              };
            } else if (prev.department) {
              // Try finding course or branch matching current department text
              const matchedCrs = (data.courses || []).find(
                (c: any) =>
                  prev.department.toLowerCase().includes(c.short_name.toLowerCase()) ||
                  c.short_name.toLowerCase().includes(prev.department.toLowerCase())
              );
              if (matchedCrs) setSelectedCourseId(matchedCrs.id);

              const matchedBr = (data.branches || []).find(
                (b: any) =>
                  prev.department.toLowerCase().includes(b.code.toLowerCase()) ||
                  b.name.toLowerCase().includes(prev.department.toLowerCase())
              );
              if (matchedBr) {
                setSelectedBranchId(matchedBr.id);
                if (matchedBr.course_id) setSelectedCourseId(matchedBr.course_id);
              }
            }
            return prev;
          });
        }
      })
      .catch(console.error);
  }, []);

  useEffect(() => {
    if (!isCommuter) return;
    const user = store.getCurrentUser();
    if (!user) return;
    const activeStudent = store.getStudents().find((s) => s.userId === user.id || s.id === user.id);
    const activeStaff = store.getStaff().find((s) => s.userId === user.id || s.id === user.id);
    const studentId = activeStudent?.id || activeStaff?.id || user.id;

    fetch(`/api/students/switch-requests?studentId=${studentId}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success && data.requests) {
          setSwitchRequests(data.requests);
        }
      })
      .catch(() => {});
  }, [currentUser, isCommuter]);

  const courseOptions = useMemo(() => {
    return (academicData.courses || []).map((crs) => ({
      value: crs.id,
      label: `${crs.short_name} — ${crs.name}`,
    }));
  }, [academicData.courses]);

  const branchOptions = useMemo(() => {
    const list = selectedCourseId
      ? (academicData.branches || []).filter((b) => b.course_id === selectedCourseId)
      : academicData.branches || [];
    return list.map((br) => ({
      value: br.id,
      label: `${br.code} — ${br.name}`,
    }));
  }, [academicData.branches, selectedCourseId]);

  const specializationOptions = useMemo(() => {
    const list = selectedBranchId
      ? (academicData.specializations || []).filter((s) => s.branch_id === selectedBranchId)
      : academicData.specializations || [];
    return list.map((sp) => ({
      value: sp.id,
      label: `${sp.short_label} (${sp.name})`,
    }));
  }, [academicData.specializations, selectedBranchId]);

  const semesterOptions = useMemo(() => {
    const crs = (academicData.courses || []).find((c) => c.id === selectedCourseId);
    const total = crs?.total_semesters || 8;
    const list: { value: string; label: string }[] = [];
    for (let i = 1; i <= total; i++) {
      const suffix = i === 1 ? "st" : i === 2 ? "nd" : i === 3 ? "rd" : "th";
      list.push({ value: `${i}${suffix} Sem`, label: `${i}${suffix} Semester` });
    }
    return list;
  }, [academicData.courses, selectedCourseId]);

  const sectionOptions = useMemo(() => {
    // Only sections that exist for this specialization + semester (no global A–H fallback)
    if (!selectedSpecializationId || !profileForm.semester) return [];
    const semNum = parseInt(String(profileForm.semester).replace(/\D/g, ""), 10);
    return (academicData.classes || [])
      .filter(
        (c) =>
          c.specialization_id === selectedSpecializationId &&
          (c.semester === profileForm.semester || (!isNaN(semNum) && c.semester_num === semNum)) &&
          c.is_active !== false
      )
      .sort((a, b) => String(a.section).localeCompare(String(b.section)))
      .map((c) => ({
        value: c.section,
        label: `Section ${c.section} (${c.name || c.section})`,
      }));
  }, [academicData.classes, selectedSpecializationId, profileForm.semester]);

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
  };

  const displayName = currentUser?.fullName || "";
  const email = currentUser?.email || null;

  if (!mounted) return null;

  const handleSaveProfile = async () => {
    if (!profileForm.fullName || profileForm.fullName.trim().length < 2) {
      toast("Full name must be at least 2 characters.", { tone: "error" });
      setSaveFeedback({ type: "error", message: "Full name must be at least 2 characters." });
      return;
    }

    setIsSaving(true);
    setSaveFeedback(null);

    try {
      const res = await fetch("/api/users/update-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(profileForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update profile");

      // The server route above saved everything; only refresh the local cache from its answer.
      const user = store.getCurrentUser();
      if (data.student?.id) store.applyServerStudent(data.student);

      // Update current user state and local storage
      if (user) {
        const updatedUser = {
          ...user,
          fullName: profileForm.fullName.trim(),
          phone: profileForm.phone?.trim() || (user as any).phone,
        };
        store.setCurrentUser(updatedUser);
        setCurrentUser(updatedUser);
      }

      setIsSavedRecently(true);
      setTimeout(() => setIsSavedRecently(false), 3500);

      const successMsg = data.message || "Profile updated successfully! All details cached.";
      setSaveFeedback({ type: "success", message: successMsg });
      toast(successMsg, { tone: "success" });
    } catch (err: any) {
      console.error("Profile save error:", err);
      const errMsg = err.message || "An error occurred while updating profile.";
      setSaveFeedback({ type: "error", message: errMsg });
      toast(errMsg, { tone: "error" });
    } finally {
      setIsSaving(false);
    }
  };

  // Inside a portal layout the layout owns <main id="main">; standalone (teacher, driver) this page does.
  const Main = isEnclosedInPortalLayout ? "div" : "main";

  return (
    <div
      className={cn(
        "min-h-[100dvh] bg-background text-foreground flex flex-col",
        isEnclosedInPortalLayout ? "pb-16" : "pb-[calc(env(safe-area-inset-bottom)+6rem)] md:pb-12"
      )}
    >
      {!isEnclosedInPortalLayout && (
        <UnifiedAppHeader
          role={detectedRole}
          portalTitle="CampusFleet"
          portalSubtitle={
            detectedRole === "teacher"
              ? "Faculty Transit & Settings"
              : detectedRole === "conductor"
              ? "Conductor Manifest & Settings"
              : detectedRole === "driver"
              ? "Driver HUD & Settings"
              : "Account & Mobility Settings"
          }
          navLinks={settingsNavLinks}
          mobilePrimaryAction={
            detectedRole === "teacher"
              ? {
                  label: "My Commute Cockpit",
                  href: "/teacher?tab=my_commute",
                  subtitle: "View seat pass & live bus tracking",
                  icon: BusFront,
                }
              : undefined
          }
        />
      )}

      <Main id={isEnclosedInPortalLayout ? undefined : "main"} className="flex-1 max-w-3xl w-full mx-auto py-6 sm:py-8 px-4 sm:px-6 min-w-0">
        <PageHeader
          className="mb-6"
          title="Settings"
          description={displayName ? `${getGreeting()}, ${displayName}` : getGreeting()}
        />

        <div className="space-y-6">
          {/* Salary payout details (drivers, conductors, managers, admins) */}
          <StaffPayoutCredentialsCard currentUser={currentUser} userRole={detectedRole} />

          <ProfileSection
            role={(currentUser as any)?.role}
            profileForm={profileForm}
            setProfileForm={setProfileForm}
            academicData={academicData}
            classesList={classesList}
            courseOptions={courseOptions}
            branchOptions={branchOptions}
            specializationOptions={specializationOptions}
            semesterOptions={semesterOptions}
            sectionOptions={sectionOptions}
            selectedCourseId={selectedCourseId}
            setSelectedCourseId={setSelectedCourseId}
            selectedBranchId={selectedBranchId}
            setSelectedBranchId={setSelectedBranchId}
            selectedSpecializationId={selectedSpecializationId}
            setSelectedSpecializationId={setSelectedSpecializationId}
            isSaving={isSaving}
            isSavedRecently={isSavedRecently}
            saveFeedback={saveFeedback}
            onSave={handleSaveProfile}
          />

          {/* Commute settings: home stop, seat and shift preferences */}
          {isCommuter && (
            <>
              {isStudent && <HomeStopSettings />}
              {isStudent && <SeatPreferencesSettings />}
              {isStudent && <ShiftPreferencesSettings />}
              {isStudent && <FaceIdSettingsCard />}
              {isTeacherRole && <TeacherBusSettings />}
            </>
          )}

          {children}
          <AppearanceSection />
          <NotificationsSection currentUser={currentUser} email={email} />
          <PrivacySection />
          <DataSection />
          <DangerZoneSection currentUser={currentUser} />
        </div>
      </Main>

      {!isEnclosedInPortalLayout && <MobileBottomNav navItems={mobileBottomNavItems} />}
    </div>
  );
}
/**
 * "Install the app" tour: only in a browser tab (not the installed app). Students also have the
 * home-stop tour on this page; two tours at once would close each other, so on a student's first
 * visit the install tour waits until that one was seen (same localStorage key as TourProvider), unless
 * it is replayed with ?tour=settings-install-v1.
 */
function useInstallTourReady(mounted: boolean, isStudent: boolean): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!mounted) return;
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (window.navigator as { standalone?: boolean }).standalone === true;
    if (standalone) return;
    const replay = new URLSearchParams(window.location.search).get("tour") === SETTINGS_INSTALL_TOUR_ID;
    let otherTourSeen = true;
    try {
      otherTourSeen = !isStudent || localStorage.getItem(`campusfleet_tour_${STUDENT_SETTINGS_TOUR_ID}`) === "1";
    } catch {}
    setReady(replay || otherTourSeen);
  }, [mounted, isStudent]);
  return ready;
}

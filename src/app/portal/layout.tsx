import React from "react";
import { getSession } from "@/lib/jwt";
import ClientPortalLayout from "./ClientPortalLayout";
import { getStudentAccess } from "@/lib/student-access";
import { getAttendancePolicy } from "@/lib/attendance/server-policy";
import { AttendancePolicyProvider } from "@/lib/attendance/policy";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  let isSubscribed = Boolean(session && session.role !== "student"); // staff/admin have access
  let photoUrl: string | null = null;
  let profileDone = false;
  let paysPerTrip = false;

  if (session?.role === "student") {
    const access = await getStudentAccess(session.userId);
    isSubscribed = access.isSubscribed;
    photoUrl = access.photoUrl;
    profileDone = access.profileDone;
    paysPerTrip = access.paysPerTrip;
  }

  // Boarding methods of the student's campus (its own transit settings, else the shared default).
  const policy = await getAttendancePolicy(session ? { userId: session.userId } : undefined);
  return (
    <AttendancePolicyProvider initial={policy}>
      <ClientPortalLayout initialIsSubscribed={isSubscribed} initialPhotoUrl={photoUrl} initialProfileDone={profileDone} initialPaysPerTrip={paysPerTrip}>
        {children}
      </ClientPortalLayout>
    </AttendancePolicyProvider>
  );
}

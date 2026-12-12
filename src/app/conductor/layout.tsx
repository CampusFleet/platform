import { homeForRoleName } from "@/lib/security/roles";
import React from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { getCrewDuty } from "@/lib/crew/duty";
import { ConductorProvider } from "@/components/conductor/ConductorContext";
import ConductorLayoutClient from "@/components/conductor/ConductorLayoutClient";
import { getAttendancePolicy } from "@/lib/attendance/server-policy";
import { AttendancePolicyProvider } from "@/lib/attendance/policy";

export const dynamic = "force-dynamic";

const ALLOWED = ["conductor"]; // one role, one portal

/**
 * Conductor portal. Data = the trip assigned to this conductor today (getCrewDuty), not a bus
 * the conductor picks. Drivers do not have access (they use /driver).
 */
export default async function ConductorLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/conductor");
  if (!ALLOWED.includes(session.role)) redirect(homeForRoleName(session.role));

  const duty = await getCrewDuty(session).catch(() => null);
  // Boarding methods of today's bus campus (else the crew member's own campus).
  const policy = await getAttendancePolicy({ busId: duty?.trip?.bus?.id ?? null, userId: session.userId });

  return (
    <AttendancePolicyProvider initial={policy}>
      <ConductorProvider initialUser={session} initialDuty={duty}>
        <ConductorLayoutClient>{children}</ConductorLayoutClient>
      </ConductorProvider>
    </AttendancePolicyProvider>
  );
}

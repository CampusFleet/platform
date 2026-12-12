import { homeForRoleName } from "@/lib/security/roles";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { getCrewDuty } from "@/lib/crew/duty";
import DriverConsole from "@/components/driver/DriverConsole";
import { getAttendancePolicy } from "@/lib/attendance/server-policy";
import { AttendancePolicyProvider } from "@/lib/attendance/policy";

export const dynamic = "force-dynamic";

const ALLOWED = ["driver"]; // one role, one portal

/** Driver console: today's trip assigned to this driver by the transport manager. */
export default async function DriverPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/driver");
  if (!ALLOWED.includes(session.role)) redirect(homeForRoleName(session.role));
  const duty = await getCrewDuty(session).catch(() => null);
  // Boarding methods of today's bus campus (else the crew member's own campus).
  const policy = await getAttendancePolicy({ busId: duty?.trip?.bus?.id ?? null, userId: session.userId });
  return (
    <AttendancePolicyProvider initial={policy}>
      <DriverConsole initialUser={session} initialDuty={duty} />
    </AttendancePolicyProvider>
  );
}

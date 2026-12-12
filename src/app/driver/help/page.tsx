import { Metadata } from "next";
import { RoleGuidePage } from "@/components/guide/RoleGuidePage";
import { DriverShell } from "@/components/driver/DriverShell";
import { getAttendancePolicy } from "@/lib/attendance/server-policy";
import { AttendancePolicyProvider } from "@/lib/attendance/policy";
import { getSession } from "@/lib/jwt";

// Reads live boarding settings / the session: never pre-render at build time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "How it works | CampusFleet",
};

/** Driver "How it works". The driver portal has no layout, so the page brings its own shell (DriverShell). */
export default async function DriverHelpPage() {
  const session = await getSession();
  const policy = await getAttendancePolicy(session ? { userId: session.userId } : undefined);
  return (
    <AttendancePolicyProvider initial={policy}>
      <DriverShell subtitle="How it works">
        <RoleGuidePage role="driver" />
      </DriverShell>
    </AttendancePolicyProvider>
  );
}

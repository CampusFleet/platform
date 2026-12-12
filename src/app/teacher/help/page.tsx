import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { getAttendancePolicy } from "@/lib/attendance/server-policy";
import { AttendancePolicyProvider } from "@/lib/attendance/policy";
import { TeacherHelp } from "@/components/teacher/TeacherGuide";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "How it works | CampusFleet" };

/** Teacher "How it works" (src/lib/guides/teacher.ts). The teacher portal has no layout; TeacherHelp brings the header. */
export default async function TeacherHelpPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/teacher/help");
  const policy = await getAttendancePolicy({ userId: session.userId });
  return (
    <AttendancePolicyProvider initial={policy}>
      <TeacherHelp />
    </AttendancePolicyProvider>
  );
}

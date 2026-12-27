import type { Metadata } from "next";
import { Suspense } from "react";
import { StudentTrustView } from "@/components/trust/StudentTrustView";

export const metadata: Metadata = { title: "Student trust | Transport Admin | CampusFleet" };
export const dynamic = "force-dynamic";

/** Student trust score of the own campus (docs/STUDENT_TRUST.md). ?student=<id> opens one student. */
export default function TransportAdminStudentTrustPage() {
  return (
    <Suspense fallback={null}>
      <StudentTrustView />
    </Suspense>
  );
}

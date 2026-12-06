import type { Metadata } from "next";
import { StudentHelp } from "@/components/portal/StudentGuide";

// Reads live boarding settings: never pre-render.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "How it works | CampusFleet" };

/** Student "How it works" (src/lib/guides/student.ts), inside the portal layout. */
export default function StudentHelpPage() {
  return <StudentHelp />;
}

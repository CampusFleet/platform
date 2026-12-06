import type { Metadata } from "next";
import TeacherRidesView from "@/components/transport-manager/TeacherRidesView";


// Session/DB access: render per request.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Teachers on the bus | Transport Manager" };

export default function TeacherRidesPage() {
  return <TeacherRidesView />;
}

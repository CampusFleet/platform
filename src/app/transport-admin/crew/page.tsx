import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { getFleetPlan } from "@/lib/manager/fleet-plan";
import CrewAssignmentView from "@/components/transport-manager/fleet-plan/CrewAssignmentView";
import { scopedFleetPlan } from "@/lib/security/campus-views";

export const metadata: Metadata = { title: "Bus crew | Transport Admin" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const session = await getSession();
  if (!session || session.role !== "transport_admin") redirect("/login?redirect=/transport-admin/crew");
  return <CrewAssignmentView initial={await scopedFleetPlan(session)} />;
}

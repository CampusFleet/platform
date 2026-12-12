import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { isRouteBoardRole } from "@/lib/security/actor";
import { getFleetPlan } from "@/lib/manager/fleet-plan";
import BusRoutesView from "@/components/transport-manager/fleet-plan/BusRoutesView";
import { scopedFleetPlan } from "@/lib/security/campus-views";
export const metadata: Metadata = { title: "Bus routes | Transport Admin" };
export const dynamic = "force-dynamic";
/** Bus → route board (admin, transport admin). Moved here from /transport-manager/bus-routes. */
export default async function Page() {
  const session = await getSession();
  if (!session || !isRouteBoardRole(session.role)) redirect("/login?redirect=/transport-admin/bus-routes");
  return <BusRoutesView initial={await scopedFleetPlan(session)} />;
}

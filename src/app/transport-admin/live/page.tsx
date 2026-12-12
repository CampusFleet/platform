import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import LiveFleetTelematicsView from "@/components/transport-manager/LiveFleetTelematicsView";
import { scopedFleetLive } from "@/lib/security/campus-views";

export const metadata: Metadata = { title: "Live fleet | Transport Admin" };
export const dynamic = "force-dynamic";

/** Live fleet in the transport admin portal (same screen as /transport-manager/live; one role, one portal). */
export default async function TransportAdminLiveFleetPage() {
  const session = await getSession();
  if (!session || session.role !== "transport_admin") redirect("/login?redirect=/transport-admin/live");
  return <LiveFleetTelematicsView initialRuns={await scopedFleetLive(session)} busPath={null} />;
}

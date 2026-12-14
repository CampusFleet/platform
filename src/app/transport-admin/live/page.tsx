import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Building2 } from "lucide-react";
import { getSession } from "@/lib/jwt";
import LiveFleetTelematicsView from "@/components/transport-manager/LiveFleetTelematicsView";
import { scopedFleetLive } from "@/lib/security/campus-views";
import { getCampusScope } from "@/lib/security/campus-scope";
import { Card, EmptyState, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Live fleet | Transport Admin" };
export const dynamic = "force-dynamic";

/** Live fleet in the transport admin portal (same screen and data as /transport-manager/live; one role, one portal). */
export default async function TransportAdminLiveFleetPage() {
  const session = await getSession();
  if (!session || session.role !== "transport_admin") redirect("/login?redirect=/transport-admin/live");
  // Buses are shown per campus; without a campus there is nothing to show (say why instead of an empty map).
  const scope = await getCampusScope(session);
  if (!scope.all && scope.campusIds.length === 0) {
    return (
      <div className="max-w-3xl mx-auto space-y-4">
        <PageHeader title="Live fleet" />
        <Card>
          <EmptyState icon={<Building2 className="w-6 h-6" />} title="You have no campus yet">
            You see the buses of the campuses you work on. Ask your administrator to give you a campus on Team and campuses.
          </EmptyState>
        </Card>
      </div>
    );
  }
  return <LiveFleetTelematicsView initialRuns={await scopedFleetLive(session)} busPath={null} />;
}

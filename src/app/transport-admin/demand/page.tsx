import { getStaffServerData } from "@/lib/staff-data";
import { isRouteBoardRole } from "@/lib/security/actor";
import TransportManagerDemandView from "@/components/transport-manager/TransportManagerDemandView";

export const dynamic = "force-dynamic";

/** Passenger demand (moved here from /transport-manager/demand): buses needed per route; "Assign buses" opens the Bus routes board. */
export default async function TransportAdminDemandPage() {
  const data = await getStaffServerData("/transport-admin/demand");
  const session = data.session;

  return (
    <TransportManagerDemandView
      initialRoutes={data.routes}
      initialBuses={data.buses}
      initialStudents={data.students}
      initialTrips={data.trips}
      canAssignBuses={Boolean(session && isRouteBoardRole(session.role))}
    />
  );
}

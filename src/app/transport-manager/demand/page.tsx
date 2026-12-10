import { getStaffServerData } from "@/lib/staff-data";
import { getSession } from "@/lib/jwt";
import { isRouteBoardRole } from "@/lib/security/actor";
import TransportManagerDemandView from "@/components/transport-manager/TransportManagerDemandView";

export const dynamic = "force-dynamic";

export default async function TransportManagerDemandPage() {
  const [data, session] = await Promise.all([getStaffServerData("/transport-manager/demand"), getSession()]);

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

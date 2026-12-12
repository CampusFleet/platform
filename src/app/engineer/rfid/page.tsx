import type { Metadata } from "next";
import { getHardwareDeskServerData } from "@/lib/transport-admin-data";
import RfidCardIssuanceView from "@/components/transport-admin/RfidCardIssuanceView";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "RFID cards | Transport engineer" };
export default async function EngineerRfidPage() {
  const data = await getHardwareDeskServerData("/engineer/rfid");
  return <RfidCardIssuanceView initialStudents={data.students} initialStops={data.stops} initialRoutes={data.routes} initialBuses={data.buses} />;
}

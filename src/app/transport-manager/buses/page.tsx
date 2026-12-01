import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { getBusDirectory } from "@/lib/manager/bus-monitor";
import BusFleetDirectoryView from "@/components/transport-manager/BusFleetDirectoryView";

export const metadata: Metadata = {
  title: "Bus Monitor & CCTV | Transport Manager",
};
export const dynamic = "force-dynamic";

export default async function TransportManagerBusesPage() {
  const session = await getSession();
  if (!session || !isManageRole(session.role)) {
    redirect("/login?redirect=/transport-manager/buses");
  }

  const data = await getBusDirectory();
  return <BusFleetDirectoryView initialBuses={data.buses} migrationReady={data.migrationReady} />;
}


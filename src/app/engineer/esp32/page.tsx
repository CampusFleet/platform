import type { Metadata } from "next";
import { getHardwareDeskServerData } from "@/lib/transport-admin-data";
import ESP32CardHolderIssuanceView from "@/components/transport-admin/ESP32CardHolderIssuanceView";
import { GateDevicesPanel } from "@/components/transport-admin/GateDevicesPanel";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "ESP32 readers and door cameras | Transport engineer" };
export default async function EngineerEsp32Page() {
  const data = await getHardwareDeskServerData("/engineer/esp32");
  return (
    <div className="space-y-6">
      <ESP32CardHolderIssuanceView initialBuses={data.buses} initialRoutes={data.routes} initialStops={data.stops} />
      <GateDevicesPanel buses={(data.buses || []).map((b: any) => ({ id: Number(b.id), busNumber: b.busNumber }))} />
    </div>
  );
}

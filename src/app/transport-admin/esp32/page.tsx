import { getHardwareDeskServerData } from "@/lib/transport-admin-data";
import { GateDevicesPanel } from "@/components/transport-admin/GateDevicesPanel";
import { PageHeader } from "@/components/ui";
import { Metadata } from "next";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Door cameras | CampusFleet",
  description: "Pair door and cabin cameras to campus buses.",
};
/**
 * Door and cabin cameras, for transport admins while their campus has no transport engineer (src/lib/security/engineering.ts).
 * RFID readers are set up over USB by transport engineers only (engineer portal → RFID readers and cards).
 */
export default async function StaffDoorCamerasPage() {
  const data = await getHardwareDeskServerData("/transport-admin/esp32");
  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <PageHeader title="Door cameras" description="Pair door and cabin cameras to buses. Bus card readers are set up by your transport engineer." />
      <GateDevicesPanel buses={(data.buses || []).map((b: any) => ({ id: Number(b.id), busNumber: b.busNumber }))} />
    </div>
  );
}

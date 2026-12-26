import type { Metadata } from "next";
import Link from "next/link";
import { getHardwareDeskServerData } from "@/lib/transport-admin-data";
import { GateDevicesPanel } from "@/components/transport-admin/GateDevicesPanel";
import { PageHeader } from "@/components/ui";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Door cameras | Transport engineer" };
/** Door and cabin cameras (Pi gate, recorder stream). RFID readers are switched on in /engineer/rfid (the developer installs them). */
export default async function EngineerDoorCamerasPage() {
  const data = await getHardwareDeskServerData("/engineer/esp32");
  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <PageHeader
        title="Door cameras"
        description={
          <>
            Pair door and cabin cameras to buses. Bus card readers are switched on in{" "}
            <Link href="/engineer/rfid" className="font-semibold text-primary underline-offset-2 hover:underline">
              RFID readers and cards
            </Link>
            .
          </>
        }
      />
      <GateDevicesPanel buses={(data.buses || []).map((b: any) => ({ id: Number(b.id), busNumber: b.busNumber }))} />
    </div>
  );
}

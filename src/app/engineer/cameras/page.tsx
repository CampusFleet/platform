import type { Metadata } from "next";
import { getHardwareDeskServerData } from "@/lib/transport-admin-data";
import { EngineerCamerasView } from "@/components/engineer/EngineerCamerasView";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bus cameras | Transport engineer" };
export default async function EngineerCamerasPage() {
  const data = await getHardwareDeskServerData("/engineer/cameras");
  return <EngineerCamerasView buses={(data.buses || []).map((b) => ({ id: b.id, number: b.busNumber, registrationNo: b.registrationNo }))} />;
}

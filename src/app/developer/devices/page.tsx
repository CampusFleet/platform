import type { Metadata } from "next";
import { DevicesView } from "@/components/devices/DevicesView";
export const metadata: Metadata = { title: "Bus devices | Developer | CampusFleet" };
export const dynamic = "force-dynamic";
/** Install RFID readers and door displays on the buses of any campus (layout checks the developer role). */
export default function DeveloperDevicesPage({ searchParams }: { searchParams: { campusId?: string } }) {
  const campusId = searchParams.campusId && /^[A-Za-z0-9_-]{1,64}$/.test(searchParams.campusId) ? searchParams.campusId : null;
  return <DevicesView initialCampusId={campusId} />;
}

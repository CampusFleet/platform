import type { Metadata } from "next";
import { BusDataSourcesView } from "@/components/transport-admin/BusDataSourcesView";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Bus Data Sources | CampusFleet",
  description: "Which device feeds each bus: live position, cameras, GPS unit, RFID reader and door cameras.",
};
export default function BusDataSourcesPage() {
  return <BusDataSourcesView />;
}

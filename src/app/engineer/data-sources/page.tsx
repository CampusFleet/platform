import type { Metadata } from "next";
import { BusDataSourcesView } from "@/components/transport-admin/BusDataSourcesView";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bus data sources | Transport engineer" };
export default function EngineerDataSourcesPage() {
  return <BusDataSourcesView />;
}

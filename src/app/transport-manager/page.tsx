import TransportManagerHubView from "@/components/transport-manager/TransportManagerHubView";
import { Metadata } from "next";


// Session/DB access: render per request.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Transport Manager | CampusFleet",
};

export default function TransportManagerDashboardPage() {
  return <TransportManagerHubView />;
}

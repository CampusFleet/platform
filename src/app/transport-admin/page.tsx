import TransportAdminHubView from "@/components/transport-admin/TransportAdminHubView";
import { Metadata } from "next";


// Session/DB access: render per request.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Transport Admin Desk | CampusFleet",
};

export default function StaffRootPage() {
  return <TransportAdminHubView />;
}

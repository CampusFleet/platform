import StaffTransportSettingsView from "@/components/transport-admin/StaffTransportSettingsView";
import { Metadata } from "next";


// Session/DB access: render per request.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Smart Transit Settings | CampusFleet",
  description: "Configure AI auto-assignment, walking distance limits, seat selection mode, and bus consolidation thresholds.",
};

export default function TransitSettingsPage() {
  return <StaffTransportSettingsView />;
}

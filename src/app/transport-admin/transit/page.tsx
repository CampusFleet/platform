import StaffTransportSettingsView from "@/components/transport-admin/StaffTransportSettingsView";
import { Metadata } from "next";
import { getSession } from "@/lib/jwt";
import { engineeringWriteDenied } from "@/lib/security/engineering";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Smart Transit Settings | CampusFleet",
  description: "Configure AI auto-assignment, walking distance limits, seat selection mode, and bus consolidation thresholds.",
};
export default async function TransitSettingsPage() {
  const session = await getSession();
  const denied = await engineeringWriteDenied(session, ["admin", "transport_admin", "transport_manager"]);
  return <StaffTransportSettingsView readOnlyReason={denied} />;
}

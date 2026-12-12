import type { Metadata } from "next";
import StaffTransportSettingsView from "@/components/transport-admin/StaffTransportSettingsView";
import { getSession } from "@/lib/jwt";
import { engineeringWriteDenied } from "@/lib/security/engineering";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Transit settings | Transport engineer" };
export default async function EngineerTransitPage() {
  const session = await getSession();
  return <StaffTransportSettingsView readOnlyReason={await engineeringWriteDenied(session)} />;
}

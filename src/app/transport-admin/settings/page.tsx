import { SettingsView } from "@/components/common/SettingsView";
import { TrustSettingsCard } from "@/components/trust/TrustSettingsCard";
import { getSession } from "@/lib/jwt";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Settings | CampusFleet",
};

export default async function SettingsPage() {
  const session = await getSession().catch(() => null);
  const role = session?.role;
  return (
    <SettingsView>
      {/* Student trust score (docs/STUDENT_TRUST.md): transport admin edits, transport manager reads. */}
      {(role === "transport_admin" || role === "transport_manager") && <TrustSettingsCard readOnly={role !== "transport_admin"} />}
    </SettingsView>
  );
}

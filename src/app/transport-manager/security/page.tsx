import { Suspense } from "react";
import { getStaffServerData } from "@/lib/staff-data";
import { getSecurityIncidents } from "@/lib/biometrics";
import { SecurityIncidentsCenterView } from "@/components/transport-manager/SecurityIncidentsCenterView";
import type { BusSecurityIncident } from "@/lib/types";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Security | Transport Manager",
  description: "Boarding alerts from cameras and Face ID, with evidence and actions.",
};

export const dynamic = "force-dynamic";

export default async function TransportManagerSecurityPage() {
  await getStaffServerData("/transport-manager/security");

  let initialIncidents: BusSecurityIncident[] = [];
  try {
    initialIncidents = await getSecurityIncidents({ limit: 100 });
  } catch (err) {
    console.warn("Server-side initial incidents fetch failed:", err);
  }

  return (
    <Suspense fallback={null}>
      <SecurityIncidentsCenterView initialIncidents={initialIncidents} />
    </Suspense>
  );
}

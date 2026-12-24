import { Suspense } from "react";
import type { Metadata } from "next";
import { FuelView } from "@/components/transport-admin/fuel/FuelView";
export const metadata: Metadata = { title: "Fuel | Super Admin | CampusFleet" };
export const dynamic = "force-dynamic";
/** Super Admin → Fuel: every campus's fuel use and cost, read only (transport admins manage it). */
export default function SuperAdminFuelPage() {
  return (
    <Suspense fallback={null}>
      <FuelView readOnly />
    </Suspense>
  );
}

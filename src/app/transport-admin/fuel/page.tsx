import { Suspense } from "react";
import type { Metadata } from "next";
import { FuelView } from "@/components/transport-admin/fuel/FuelView";
export const metadata: Metadata = { title: "Fuel | Transport Admin | CampusFleet" };
export const dynamic = "force-dynamic";
/** Transport admin → Fuel: level, refuels, drops, km/L, prices and cost of the campus's buses (from the recorders). */
export default function TransportAdminFuelPage() {
  return (
    <Suspense fallback={null}>
      <FuelView />
    </Suspense>
  );
}

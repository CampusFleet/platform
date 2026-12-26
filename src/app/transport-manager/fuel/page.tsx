import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { fuelCaptureBuses } from "@/lib/fuel/bills-server";
import { ManagerFuelBillsView } from "@/components/transport-manager/ManagerFuelBillsView";
export const metadata: Metadata = { title: "Fuel bills | Transport Manager" };
export const dynamic = "force-dynamic";
/**
 * Fuel bills for the transport manager (docs/FUEL_BILLS.md): add a bill for any bus of the own campus and see the
 * refuels (read only). Prices, pumps, budget, review and expenses stay with the transport admin.
 */
export default async function ManagerFuelPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/transport-manager/fuel");
  if (session.role !== "transport_manager") redirect("/transport-manager");
  const buses = await fuelCaptureBuses(session).catch(() => []);
  return (
    <Suspense fallback={null}>
      <ManagerFuelBillsView buses={buses} />
    </Suspense>
  );
}

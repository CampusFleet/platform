import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { CampusQrView } from "@/components/transport-manager/CampusQrView";
export const metadata: Metadata = { title: "Campus check-in QR | Transport Manager" };
export const dynamic = "force-dynamic";
/** Campus check-in QR: any student of the manager's campus scans it to mark their own bus (docs/BOARDING_LAYERS.md layer 4). */
export default async function CampusQrPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/transport-manager/campus-qr");
  if (session.role !== "transport_manager") redirect("/transport-manager");
  return <CampusQrView />;
}

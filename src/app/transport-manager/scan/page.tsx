import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { ManagerPassScanView } from "@/components/transport-manager/ManagerPassScanView";

export const metadata: Metadata = { title: "Scan a pass | Transport Manager" };
export const dynamic = "force-dynamic";

/** Manager pass scanner: board any student on their own bus today from their backup QR pass. */
export default async function TransportManagerScanPage() {
  const session = await getSession();
  if (!session || !isManageRole(session.role)) redirect("/login?redirect=/transport-manager/scan");
  return <ManagerPassScanView />;
}

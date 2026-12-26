import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReaderSetupView } from "@/components/devices/ReaderSetupView";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Set up a bus reader | Developer | CampusFleet" };
/** Guided USB setup of one bus's RFID reader (src/lib/rfid-reader/shared/setup-flow.ts). The API checks the bus exists. */
export default function DeveloperRfidSetupPage({ params }: { params: { busId: string } }) {
  const busId = Number(params.busId);
  if (!Number.isInteger(busId) || busId <= 0) notFound();
  return <ReaderSetupView busId={busId} />;
}

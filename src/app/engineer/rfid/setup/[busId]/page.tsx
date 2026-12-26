import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReaderSetupView } from "@/components/engineer/rfid/ReaderSetupView";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Set up a bus reader | Transport engineer" };

/** Guided USB setup of one bus's RFID reader (src/lib/rfid-reader/shared/setup-flow.ts). The bus is checked by the API. */
export default function EngineerRfidSetupPage({ params }: { params: { busId: string } }) {
  const busId = Number(params.busId);
  if (!Number.isInteger(busId) || busId <= 0) notFound();
  return <ReaderSetupView busId={busId} />;
}

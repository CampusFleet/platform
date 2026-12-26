import type { Metadata } from "next";
import { BusDisplaysView } from "@/components/engineer/bus-displays/BusDisplaysView";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bus door displays | Transport engineer" };
/** ESP32 door displays: switch on or off per bus, status (docs/DEVICE_SETUP_SPLIT.md). The developer installs them. */
export default function EngineerBusDisplaysPage() {
  return <BusDisplaysView />;
}

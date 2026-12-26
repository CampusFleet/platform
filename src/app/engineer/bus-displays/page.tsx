import type { Metadata } from "next";
import { BusDisplaysView } from "@/components/engineer/bus-displays/BusDisplaysView";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Bus door displays | Transport engineer" };
/** ESP32 door displays: wiring guide, firmware and sealed key over USB, checks (docs/CODEMAP.md §8 "Bus door displays"). */
export default function EngineerBusDisplaysPage() {
  return <BusDisplaysView />;
}

import type { Metadata } from "next";
import { Cable, Camera, Cpu, Radio, Settings2 } from "lucide-react";
import { HubDashboardView, type HubModule } from "@/components/common/HubDashboardView";
import { EngineerHubTour } from "@/components/engineer/EngineerHubTour";

export const metadata: Metadata = { title: "Transport engineer | CampusFleet" };

const modules: HubModule[] = [
  { title: "Bus cameras", description: "Camera functions, live preview and seat marking for each recorder.", icon: Camera, href: "/engineer/cameras" },
  { title: "Bus data sources", description: "Which device gives each bus its live position; link recorders.", icon: Cable, href: "/engineer/data-sources" },
  { title: "ESP32 readers and door cameras", description: "Pair RFID readers, GPS units and door cameras to buses.", icon: Cpu, href: "/engineer/esp32" },
  { title: "RFID cards", description: "Give students their RFID cards and check the last tap.", icon: Radio, href: "/engineer/rfid" },
  { title: "Transit settings", description: "Boarding checks, walking distance, ride time and roll call timing.", icon: Settings2, href: "/engineer/transit" },
];

/** Transport engineer hub: technical setup for the campuses the administrator gave. */
export default function EngineerHome() {
  return (
    <>
      <HubDashboardView title="Transport engineer" subtitle="Technical setup for your campuses." modules={modules} tour="engineer-hub-modules" />
      <EngineerHubTour />
    </>
  );
}

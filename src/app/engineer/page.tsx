import type { Metadata } from "next";
import { Cable, Camera, Cpu, MonitorSmartphone, Radio, Settings2 } from "lucide-react";
import { HubDashboardView, type HubModule } from "@/components/common/HubDashboardView";
import { EngineerHubTour } from "@/components/engineer/EngineerHubTour";

export const metadata: Metadata = { title: "Transport engineer | CampusFleet" };

const modules: HubModule[] = [
  { title: "Bus cameras", description: "Camera functions, live preview and seat marking for each recorder.", icon: Camera, href: "/engineer/cameras" },
  { title: "Bus data sources", description: "Which device gives each bus its live position; link recorders.", icon: Cable, href: "/engineer/data-sources" },
  { title: "RFID readers and cards", description: "Set up each bus's card reader over USB and give students their cards.", icon: Radio, href: "/engineer/rfid" },
  { title: "Bus door displays", description: "Wire, install and check the ESP32 door screens for your buses.", icon: MonitorSmartphone, href: "/engineer/bus-displays" },
  { title: "Door cameras", description: "Pair door and cabin cameras to buses, check their health.", icon: Cpu, href: "/engineer/esp32" },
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

import type { Metadata } from "next";
import { Wrench } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Transport engineer | CampusFleet" };

export default function EngineerHome() {
  return (
    <div className="space-y-4">
      <PageHeader title="Transport engineer" description="Technical setup for the campuses your administrator gave you." />
      <Card>
        <EmptyState icon={<Wrench className="w-5 h-5" />} title="Your tools are being moved here">
          Bus cameras and seat marking, RFID cards, ESP32 terminals, Bus Data Sources and transit settings move to this portal
          next. Until then, ask your administrator.
        </EmptyState>
      </Card>
    </div>
  );
}

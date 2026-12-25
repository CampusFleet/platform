"use client";
import React from "react";
import { useConductorContext } from "@/components/conductor/ConductorContext";
import { BusQrTab } from "@/components/conductor/tabs/BusQrTab";
import { EmptyState } from "@/components/ui";
import { QrCode } from "lucide-react";
/** Conductor's live check-in QR. Always on (not a boarding-method setting); the server checks crew of the bus today. */
export default function BusQrPage() {
  const { activeTrip, bus, route } = useConductorContext();
  if (!activeTrip) {
    return (
      <EmptyState className="mt-10" icon={<QrCode className="w-6 h-6" />} title="No trip right now">
        The live check-in QR appears here once you have a trip for today.
      </EmptyState>
    );
  }
  return <BusQrTab activeTrip={activeTrip} bus={bus} route={route} />;
}

"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { store } from "@/lib/client-store";
import { Bus } from "@/lib/types";
import { QRCodeSVG } from "qrcode.react";
import { ArrowLeft, Printer } from "lucide-react";
import { Alert, Badge, Button, IconButton, PageHeader, Skeleton } from "@/components/ui";

export default function TransportAdminSeatQRsPage() {
  const params = useParams();
  const router = useRouter();
  const busId = params.busId as string;

  const [bus, setBus] = useState<Bus | null>(null);

  useEffect(() => {
    if (busId) {
      const buses = store.getBuses();
      const foundBus = buses.find((b) => b.id === Number(busId));
      if (foundBus) {
        setBus(foundBus);
      }
    }
  }, [busId]);

  if (!bus) {
    return (
      <div className="max-w-6xl mx-auto space-y-4" aria-busy="true">
        <span className="sr-only" role="status">Loading bus details…</span>
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="h-44 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  // Generate an array of seat numbers from 1 to capacity
  const seats = Array.from({ length: bus.capacity }, (_, i) => i + 1);

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-20">
      <div className="print:hidden">
        <PageHeader
          back={
            <IconButton label="Back" icon={<ArrowLeft className="w-5 h-5" />} onClick={() => router.back()} className="-ml-2" />
          }
          title={`Seat QR codes: ${bus.busNumber}`}
          description={`${bus.registrationNo} · ${bus.capacity} seats`}
          actions={
            <Button onClick={() => window.print()}>
              <Printer aria-hidden className="w-4 h-4" />
              Print all
            </Button>
          }
        />
      </div>

      <Alert tone="info" title="Printing tip" className="print:hidden">
        Print on A4 sticker sheets. Turn on &quot;Background graphics&quot; and set margins to minimum in the print dialog.
      </Alert>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 print:grid-cols-4 print:gap-2 print:p-0">
        {seats.map((seatNumber) => {
          const qrPayload = JSON.stringify({
            type: "SEAT_QR",
            busId: bus.id,
            seatId: seatNumber,
            busNumber: bus.busNumber,
          });

          return (
            <div
              key={seatNumber}
              className="bg-card border border-border rounded-2xl p-4 flex flex-col items-center text-center shadow-sm min-w-0 print:shadow-none print:rounded-lg print:break-inside-avoid"
            >
              <div className="w-full flex justify-between items-center gap-2 mb-3 min-w-0">
                <span className="text-xs font-semibold text-muted-foreground truncate">{bus.busNumber}</span>
                <Badge className="print:bg-white print:text-black">Seat {seatNumber}</Badge>
              </div>

              <div className="bg-white p-2 rounded-xl mb-3 print:p-0">
                <QRCodeSVG value={qrPayload} size={100} level="H" className="w-full h-auto max-w-[120px]" title={`Seat ${seatNumber} QR code`} />
              </div>

              <p className="text-xs text-muted-foreground">Scan with the CampusFleet app to board</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

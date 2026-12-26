import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui";
import { RfidReadersView } from "@/components/engineer/rfid/RfidReadersView";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "RFID readers and cards | Transport engineer" };

/** Bus RFID readers (set up over USB, key sealed to the board) and students' cards. Engineers only (layout). */
export default function EngineerRfidPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-2xl max-w-6xl mx-auto" />}>
      <RfidReadersView />
    </Suspense>
  );
}

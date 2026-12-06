"use client";

import React from "react";
import { CreditCard, ShieldCheck } from "lucide-react";
import { Alert, Card, CardHeader } from "@/components/ui";
import type { PickupOption } from "./form";

/** Onboarding section 4: what the student is about to pay for. Every value is "Not set" until known. */
export function PaySummarySection({ selected, fee }: { selected: PickupOption | null; fee: number | null }) {
  return (
    <Card>
      <CardHeader icon={<CreditCard className="w-5 h-5" />} title="4. Pay and activate" subtitle="Your pass works on the next trip after payment" />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm items-baseline">
        <dt className="text-muted-foreground">Pickup stop</dt>
        <dd className="font-semibold text-foreground text-right truncate">{selected?.name || "Not set"}</dd>
        <dt className="text-muted-foreground">Route</dt>
        <dd className="font-semibold text-foreground text-right truncate">{selected?.routeName || "Not set"}</dd>
        <dt className="text-muted-foreground">Zone</dt>
        <dd className="font-semibold text-foreground text-right truncate">{selected?.zoneName || "Not set"}</dd>
        <dt className="text-muted-foreground">Semester fee</dt>
        <dd className="text-2xl font-bold tabular-nums text-foreground text-right">{fee != null ? `₹${fee.toLocaleString("en-IN")}` : "Not set"}</dd>
      </dl>
      {selected && fee == null && (
        <Alert tone="warning" className="mt-3">
          The fee for this stop is not set yet. Choose another stop or contact the transport office.
        </Alert>
      )}
      <p className="mt-3 text-xs text-muted-foreground flex items-start gap-1.5">
        <ShieldCheck aria-hidden className="w-4 h-4 shrink-0" /> The amount is checked again on our server before you pay with Razorpay.
      </p>
    </Card>
  );
}

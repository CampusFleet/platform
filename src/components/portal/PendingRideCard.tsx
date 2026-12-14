"use client";
import React, { useState } from "react";
import { Clock } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, LinkButton } from "@/components/ui";
import { formatRupees, topupPrefillRupees } from "@/lib/fares/wallet-shared";
import { startPayment } from "@/components/portal/payments/usePayments";

/** A pay-per-trip ride waiting for payment (server: lib/fares/pending-ride.ts). Shift and time only, never bus details. */
export interface PendingRideView {
  shiftName: string | null;
  date: string;
  departureTime: string | null;
  farePaise: number;
  shortPaise: number;
  cutoffAt: string;
}

const istTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const istDay = (ymd: string) => {
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 5.5 * 3600_000 + 86_400_000).toISOString().slice(0, 10);
  if (ymd === today) return "Today";
  if (ymd === tomorrow) return "Tomorrow";
  return new Date(`${ymd}T00:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
};

/**
 * Pending ride card (fares plan F5): add money to the wallet, or pay exactly what this ride still needs.
 * Bus number, seat and live position appear on My Commute once the fare is paid.
 */
export default function PendingRideCard({ ride, onAddMoney }: { ride: PendingRideView; /** On the wallet page: fill the amount instead of opening the wallet. */ onAddMoney?: (rupees: number) => void }) {
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const payRide = async () => {
    setPaying(true);
    setError(null);
    try {
      await startPayment({ purpose: "RIDE_PAYMENT", callbackPath: "/portal" });
    } catch (e) {
      setError((e as Error).message);
      setPaying(false);
    }
  };
  const extra = ride.shortPaise > ride.farePaise;
  return (
    <Card className="border-warning/40">
      <CardHeader
        icon={<Clock className="w-5 h-5" />}
        title="Pay to get your bus details"
        subtitle={`${istDay(ride.date)} · ${ride.shiftName || "Your ride"}${ride.departureTime ? ` · ${ride.departureTime}` : ""}`}
        action={<Badge tone="amber" dot>Payment pending</Badge>}
      />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm items-baseline">
        <dt className="text-muted-foreground">Fare</dt>
        <dd className="font-semibold text-foreground text-right tabular-nums">{formatRupees(ride.farePaise)}</dd>
        <dt className="text-muted-foreground">Pay by</dt>
        <dd className="font-semibold text-foreground text-right">{istTime(ride.cutoffAt)}</dd>
      </dl>
      {extra && (
        <p className="mt-2 text-xs text-muted-foreground">
          {formatRupees(ride.shortPaise)} includes earlier unpaid rides, which are paid first.
        </p>
      )}
      <p className="mt-2 text-xs text-muted-foreground">Not paid by {istTime(ride.cutoffAt)}? The ride is released and nothing is charged.</p>
      {error && <Alert tone="danger" className="mt-3">{error}</Alert>}
      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Button size="lg" onClick={payRide} loading={paying} disabled={paying}>
          Pay {formatRupees(ride.shortPaise)} for this ride
        </Button>
        {onAddMoney ? (
          <Button variant="secondary" size="lg" onClick={() => onAddMoney(topupPrefillRupees(ride.shortPaise))}>
            Add money to wallet
          </Button>
        ) : (
          <LinkButton href={`/portal/wallet?amount=${topupPrefillRupees(ride.shortPaise)}`} variant="secondary" size="lg">
            Add money to wallet
          </LinkButton>
        )}
      </div>
    </Card>
  );
}

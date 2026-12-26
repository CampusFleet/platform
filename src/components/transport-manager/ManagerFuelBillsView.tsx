"use client";
import React, { useState } from "react";
import { useSearchParams } from "next/navigation";
import { BusFront, Plus } from "lucide-react";
import { Button, EmptyState, Field, Input, PageHeader } from "@/components/ui";
import { AddFuelBillSheet } from "@/components/transport-admin/fuel/AddFuelBillSheet";
import { FuelRefuelsSection } from "@/components/transport-admin/fuel/FuelRefuelsSection";
/**
 * /transport-manager/fuel (docs/FUEL_BILLS.md): "Add fuel bill" for any bus of the manager's campus (live photo,
 * next to the bus) and the month's refuels read only (photo, place, map pin, flags, who; sensor drops with them).
 * `?bill=` opens a bill and `?event=` marks a drop (links from alerts).
 */
const istMonth = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7);
export function ManagerFuelBillsView({ buses }: { buses: { id: number; busNumber: number }[] }) {
  const params = useSearchParams();
  const [month, setMonth] = useState(istMonth());
  const [adding, setAdding] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const focusId = params.get("bill") ?? params.get("event");
  return (
    <div className="space-y-4 max-w-5xl mx-auto min-w-0">
      <PageHeader
        title="Fuel bills"
        description="See refuels with photo and place, and add a bill for any bus of your campus."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            {buses.length > 0 && (
              <Button onClick={() => setAdding(true)}>
                <Plus aria-hidden className="w-4 h-4" /> Add fuel bill
              </Button>
            )}
            <Field label="Month" className="w-40">
              <Input type="month" value={month} max={istMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            </Field>
          </div>
        }
      />
      {buses.length === 0 ? (
        <EmptyState icon={<BusFront className="w-6 h-6" />} title="No buses on your campus">
          Ask the transport admin to add the buses of your campus.
        </EmptyState>
      ) : (
        <FuelRefuelsSection month={month} campusId="" buses={buses} canEdit={false} readOnly focusId={focusId} reloadKey={reloadKey} />
      )}
      {adding && <AddFuelBillSheet buses={buses} onClose={() => setAdding(false)} onSaved={() => setReloadKey((k) => k + 1)} />}
    </div>
  );
}

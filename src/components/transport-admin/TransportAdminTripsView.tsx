"use client";
import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { store } from "@/lib/client-store";
import { getTodayIST } from "@/lib/time-manager";
import { Clock, Plus } from "lucide-react";
import { Button, PageHeader, useConfirm, useToast } from "@/components/ui";
import { TransportAdminTripForm } from "./TransportAdminTripForm";
import { TransportAdminTripsDrill } from "./TransportAdminTripsDrill";
import type { Trip, Bus, Route, Shift, Staff, Booking } from "@/lib/types";
import { guideHref } from "@/lib/guides/guide-href";

export interface TransportAdminTripsProps {
  initialTrips?: Trip[];
  initialBuses?: Bus[];
  initialRoutes?: Route[];
  initialShifts?: Shift[];
  initialStaff?: Staff[];
  initialBookings?: Booking[];
}

/**
 * Transport admin → Trips: cards under cards (date → shift → route → bus → riders as a list or on the bus
 * seat layout), see TransportAdminTripsDrill. Scheduling a one-off commuter run and cancelling a run stay here.
 */
export default function TransportAdminTripsView({
  initialTrips = [],
  initialBuses = [],
  initialRoutes = [],
  initialShifts = [],
  initialStaff = [],
}: TransportAdminTripsProps = {}) {
  const searchParams = useSearchParams();
  const queryShiftId = searchParams?.get("shiftId");

  const [buses, setBuses] = useState<Bus[]>(() => (initialBuses.length > 0 ? initialBuses : store.getBuses()));
  const [routes, setRoutes] = useState<Route[]>(() => (initialRoutes.length > 0 ? initialRoutes : store.getRoutes()));
  const [shifts, setShifts] = useState<Shift[]>(() => (initialShifts.length > 0 ? initialShifts : store.getShifts()));
  const [staff, setStaff] = useState<Staff[]>(() => (initialStaff.length > 0 ? initialStaff : store.getStaff()));
  const [refreshKey, setRefreshKey] = useState(0);

  const [isAddTripOpen, setIsAddTripOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const toast = useToast();
  const confirmDialog = useConfirm();

  const commuterShifts = useMemo(
    () => shifts.filter((s) => s.isActive !== false && !s.isSpecial && s.direction !== "CAMPUS_TO_CAMPUS"),
    [shifts]
  );

  const [newTrip, setNewTrip] = useState<{
    tripDate: string;
    routeId: string;
    busId: number;
    shiftId: string;
    driverId: string;
    conductorId: string;
  }>({
    tripDate: searchParams?.get("day") || getTodayIST(),
    routeId: "",
    busId: -1,
    shiftId: queryShiftId || "",
    driverId: "",
    conductorId: "",
  });

  useEffect(() => {
    const unsub = store.subscribe(() => {
      setBuses(store.getBuses());
      setRoutes(store.getRoutes());
      setShifts(store.getShifts());
      setStaff(store.getStaff());
    });
    return unsub;
  }, []);

  const cancelRun = async (tripId: string, label: string): Promise<boolean> => {
    const ok = await confirmDialog({
      title: `Cancel ${label}?`,
      message: "The run is removed from the schedule. Its riders are moved to another bus on the route when there is room, or told.",
      confirmLabel: "Cancel run",
      cancelLabel: "Keep run",
      destructive: true,
    });
    if (!ok) return false;
    try {
      await store.deleteTrip(tripId);
      toast(`${label} cancelled`);
      return true;
    } catch (e: any) {
      toast("Could not cancel the run: " + (e.message || "Unknown error"), { tone: "error" });
      return false;
    }
  };

  const handleCreateTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTrip.routeId || newTrip.busId <= 0 || !newTrip.shiftId) {
      toast("Choose a route, a bus and a shift", { tone: "error" });
      return;
    }
    setIsSubmitting(true);
    try {
      const busObj = buses.find((b) => b.id === newTrip.busId);
      const routeObj = routes.find((r) => r.id === newTrip.routeId);
      const shiftObj = commuterShifts.find((s) => s.id === newTrip.shiftId);
      const prefix = shiftObj?.direction === "CAMPUS_TO_HOME" ? "C2H" : "H2C";
      const tripCode = `${prefix}-${routeObj?.code || "R"}-${busObj ? `BUS${busObj.busNumber}` : "BUS"}-${(shiftObj?.startTime || "07:30").replace(":", "")}-${Math.floor(100 + Math.random() * 900)}`;
      await store.createTrip({
        tripCode,
        routeId: newTrip.routeId,
        busId: newTrip.busId,
        shiftId: newTrip.shiftId,
        driverId: newTrip.driverId || "",
        conductorId: newTrip.conductorId || "",
        tripDate: newTrip.tripDate,
        status: "SCHEDULED",
        delayMinutes: 0,
        manifestLocked: false,
        currentStopIndex: 0,
      });
      setIsAddTripOpen(false);
      setRefreshKey((k) => k + 1);
      toast(`Trip scheduled at ${shiftObj?.startTime || "the departure time"}`);
    } catch (err: any) {
      toast("Could not schedule the trip: " + (err.message || "Unknown error"), { tone: "error" });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-16">
      <PageHeader
        title="Trips"
        description="See who rides each bus."
        info={{ text: "Pick a date, then a shift, a route and a bus to see who rides it.", href: guideHref("transport_admin") }}
        actions={
          <>
            <Link
              href="/transport-admin/shifts"
              className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Clock aria-hidden className="w-4 h-4" />
              Shifts ({commuterShifts.length})
            </Link>
            <Button
              onClick={() => {
                setNewTrip((p) => ({ ...p, tripDate: searchParams?.get("day") || getTodayIST() }));
                setIsAddTripOpen(true);
              }}
            >
              <Plus aria-hidden className="w-4 h-4" />
              Schedule trip
            </Button>
          </>
        }
      />

      <TransportAdminTripsDrill
        refreshKey={refreshKey}
        onCancelRun={cancelRun}
      />

      <TransportAdminTripForm
        open={isAddTripOpen}
        newTrip={newTrip}
        setNewTrip={setNewTrip}
        routes={routes.filter((r) => r.routeKind !== "INTER_CAMPUS")}
        shifts={commuterShifts}
        buses={buses}
        staff={staff}
        isSubmitting={isSubmitting}
        onSubmit={handleCreateTrip}
        onClose={() => setIsAddTripOpen(false)}
      />
    </div>
  );
}

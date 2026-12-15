"use client";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { store } from "@/lib/client-store";
import { getTodayIST } from "@/lib/time-manager";
import { Clock, Plus } from "lucide-react";
import { Button, PageHeader, useConfirm, useToast } from "@/components/ui";
import { TransportAdminTripAllocationSheet, TransportAdminTripForm } from "./TransportAdminTripForm";
import { TransportAdminTripsDrill } from "./TransportAdminTripsDrill";
import type { Trip, Bus, Route, Shift, Staff, Booking, Student, SpecialShiftAllocation } from "@/lib/types";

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
 * seat layout), see TransportAdminTripsDrill. Scheduling a one-off trip, cancelling a run and allocating
 * students to a special run stay here.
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

  const [trips, setTrips] = useState<Trip[]>(() => (initialTrips.length > 0 ? initialTrips : store.getTrips()));
  const [buses, setBuses] = useState<Bus[]>(() => (initialBuses.length > 0 ? initialBuses : store.getBuses()));
  const [routes, setRoutes] = useState<Route[]>(() => (initialRoutes.length > 0 ? initialRoutes : store.getRoutes()));
  const [shifts, setShifts] = useState<Shift[]>(() => (initialShifts.length > 0 ? initialShifts : store.getShifts()));
  const [staff, setStaff] = useState<Staff[]>(() => (initialStaff.length > 0 ? initialStaff : store.getStaff()));
  const [students, setStudents] = useState<Student[]>(() => store.getStudents());
  const [allocations, setAllocations] = useState<SpecialShiftAllocation[]>(() => store.getSpecialShiftAllocations());
  const [refreshKey, setRefreshKey] = useState(0);

  const [isAddTripOpen, setIsAddTripOpen] = useState(false);
  const [allocatingTrip, setAllocatingTrip] = useState<Trip | null>(null);
  const [studentSearch, setStudentSearch] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const toast = useToast();
  const confirmDialog = useConfirm();

  const [newTrip, setNewTrip] = useState<{
    tripDate: string;
    routeId: string;
    busId: number;
    shiftId: string;
    driverId: string;
    conductorId: string;
    isSpecial: boolean;
    facilityType: "REGULAR" | "PLACEMENT_DRIVE" | "EVENT";
  }>({
    tripDate: searchParams?.get("day") || getTodayIST(),
    routeId: "",
    busId: -1,
    shiftId: queryShiftId || "",
    driverId: "",
    conductorId: "",
    isSpecial: false,
    facilityType: "REGULAR",
  });

  useEffect(() => {
    const unsub = store.subscribe(() => {
      setTrips(store.getTrips());
      setBuses(store.getBuses());
      setRoutes(store.getRoutes());
      setShifts(store.getShifts());
      setStaff(store.getStaff());
      setStudents(store.getStudents());
      setAllocations(store.getSpecialShiftAllocations());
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

  /** Special runs (placement drive, event): students are allocated by hand. */
  const specialTrip = (tripId: string) => {
    const t = trips.find((x) => x.id === tripId);
    if (!t) return null;
    const sh = shifts.find((s) => s.id === t.shiftId);
    return t.isSpecial || sh?.isSpecial ? t : null;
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
      const shiftObj = shifts.find((s) => s.id === newTrip.shiftId);
      const prefix = shiftObj?.direction === "HOME_TO_CAMPUS" ? "H2C" : shiftObj?.direction === "CAMPUS_TO_HOME" ? "C2H" : "C2C";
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
        isSpecial: newTrip.isSpecial,
        facilityType: newTrip.facilityType,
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
        description="Pick a date, then a shift, a route and a bus to see who rides it."
        actions={
          <>
            <Link
              href="/transport-admin/shifts"
              className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Clock aria-hidden className="w-4 h-4" />
              Shifts ({shifts.length})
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
        canAllocate={(id) => Boolean(specialTrip(id))}
        onAllocate={(id) => setAllocatingTrip(specialTrip(id))}
      />

      <TransportAdminTripForm
        open={isAddTripOpen}
        newTrip={newTrip}
        setNewTrip={setNewTrip}
        routes={routes}
        shifts={shifts}
        buses={buses}
        staff={staff}
        isSubmitting={isSubmitting}
        onSubmit={handleCreateTrip}
        onClose={() => setIsAddTripOpen(false)}
      />

      <TransportAdminTripAllocationSheet
        allocatingTrip={allocatingTrip}
        shifts={shifts}
        routes={routes}
        buses={buses}
        students={students}
        allocations={allocations}
        setAllocations={setAllocations}
        studentSearch={studentSearch}
        setStudentSearch={setStudentSearch}
        showToast={(m: string) => toast(m)}
        onClose={() => {
          setAllocatingTrip(null);
          setStudentSearch("");
        }}
      />
    </div>
  );
}

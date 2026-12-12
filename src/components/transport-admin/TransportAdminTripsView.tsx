"use client";

import React, { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { store } from "@/lib/client-store";
import { formatTime, formatDate } from "@/lib/utils";
import { getTodayIST, isTripCutoffPassed } from "@/lib/time-manager";
import { CalendarDays, Clock, LayoutGrid, Plus, Search, Table as TableIcon } from "lucide-react";
import { Button, Card, Field, Input, PageHeader, Segmented, Stat, cn, useConfirm, useToast } from "@/components/ui";
import { TransportAdminTripsBusExplorer, TransportAdminTripsFeed } from "./TransportAdminTripsList";
import { TransportAdminTripAllocationSheet, TransportAdminTripForm } from "./TransportAdminTripForm";
import type { TripsCtx } from "./TransportAdminTripsShared";
import type {
  Trip,
  Bus,
  Route,
  Shift,
  Staff,
  Booking,
  TripDirection,
  Student,
  SpecialShiftAllocation,
} from "@/lib/types";

export interface TransportAdminTripsProps {
  initialTrips?: Trip[];
  initialBuses?: Bus[];
  initialRoutes?: Route[];
  initialShifts?: Shift[];
  initialStaff?: Staff[];
  initialBookings?: Booking[];
}

export type TripsViewMode = "FEED" | "BUS_EXPLORER";
export type FeedLayout = "CARDS" | "TABLE";

export default function TransportAdminTripsView({
  initialTrips = [],
  initialBuses = [],
  initialRoutes = [],
  initialShifts = [],
  initialStaff = [],
  initialBookings = [],
}: TransportAdminTripsProps = {}) {
  const searchParams = useSearchParams();
  const queryShiftId = searchParams?.get("shiftId");

  const [trips, setTrips] = useState<Trip[]>(() =>
    initialTrips.length > 0 ? initialTrips : store.getTrips()
  );
  const [buses, setBuses] = useState<Bus[]>(() =>
    initialBuses.length > 0 ? initialBuses : store.getBuses()
  );
  const [routes, setRoutes] = useState<Route[]>(() =>
    initialRoutes.length > 0 ? initialRoutes : store.getRoutes()
  );
  const [shifts, setShifts] = useState<Shift[]>(() =>
    initialShifts.length > 0 ? initialShifts : store.getShifts()
  );
  const [staff, setStaff] = useState<Staff[]>(() =>
    initialStaff.length > 0 ? initialStaff : store.getStaff()
  );
  const [bookings, setBookings] = useState<Booking[]>(() =>
    initialBookings.length > 0 ? initialBookings : store.getBookings()
  );
  const [students, setStudents] = useState<Student[]>(() => store.getStudents());
  const [allocations, setAllocations] = useState<SpecialShiftAllocation[]>(() =>
    store.getSpecialShiftAllocations()
  );

  // View Modes: Dispatches Feed (Cards/Table) vs. Bus Fleet Explorer
  const [viewMode, setViewMode] = useState<TripsViewMode>("FEED");
  const [feedLayout, setFeedLayout] = useState<FeedLayout>("CARDS");

  // Filters
  const [selectedDirection, setSelectedDirection] = useState<"ALL" | TripDirection>("ALL");
  const [selectedShiftId, setSelectedShiftId] = useState<string>("ALL");
  const [selectedStatus, setSelectedStatus] = useState<"ALL" | string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  // Modals & Feedback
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
    tripDate: getTodayIST(),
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
      setBookings(store.getBookings());
      setStudents(store.getStudents());
      setAllocations(store.getSpecialShiftAllocations());
    });
    return unsub;
  }, []);

  // Pre-fill route, bus, shift if modal opens
  useEffect(() => {
    if (routes.length > 0 && !newTrip.routeId) {
      const activeBus = buses.find((b) => b.status === "ACTIVE") || buses[0];
      setNewTrip((prev) => ({
        ...prev,
        routeId: routes[0]?.id || "",
        busId: prev.busId > 0 ? prev.busId : (activeBus?.id || -1),
        shiftId: prev.shiftId || shifts[0]?.id || "",
        driverId: staff.find((s) => s.role === "driver")?.id || "",
        conductorId: staff.find((s) => s.role === "conductor")?.id || "",
      }));
    }
  }, [routes, buses, shifts, staff, newTrip.routeId]);

  // If redirected with ?shiftId=..., open modal with prefilled shift
  useEffect(() => {
    if (queryShiftId && shifts.some((s) => s.id === queryShiftId)) {
      setNewTrip((prev) => ({ ...prev, shiftId: queryShiftId }));
      setIsAddTripOpen(true);
    }
  }, [queryShiftId, shifts]);

  const todayDate = useMemo(() => getTodayIST(), []);
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    const today = getTodayIST();
    const sourceTrips = initialTrips.length > 0 ? initialTrips : store.getTrips();
    const hasToday = sourceTrips.some((t) => t.tripDate === today);
    if (hasToday) return today;
    const dates = sourceTrips.map((t) => t.tripDate).filter(Boolean).sort();
    return dates.length > 0 ? dates[dates.length - 1] : today;
  });

  const availableDates = useMemo(() => {
    return Array.from(new Set(trips.map((t) => t.tripDate).filter(Boolean))).sort().reverse();
  }, [trips]);

  const showToast = (msg: string) => toast(msg);

  // Helper: Trip direction resolution
  const getTripDirection = (trip: Trip): TripDirection => {
    const tripCode = (trip.tripCode || "").toUpperCase();
    const sh = shifts.find((s) => s.id === trip.shiftId);
    const shiftType = (sh?.shiftType || "").toUpperCase();

    if (
      tripCode.includes("C2C") ||
      tripCode.includes("BUS21") ||
      tripCode.includes("DDN") ||
      trip.isSpecial ||
      sh?.direction === "CAMPUS_TO_CAMPUS"
    ) {
      return "CAMPUS_TO_CAMPUS";
    }
    if (sh?.direction === "CAMPUS_TO_HOME" || shiftType === "EVENING" || tripCode.endsWith("-E") || tripCode.includes("-E-")) {
      return "CAMPUS_TO_HOME";
    }
    if (sh?.direction) return sh.direction;
    return "HOME_TO_CAMPUS";
  };

  const getCleanBusNumber = (busNumber: number): string => {
    return `Bus ${busNumber}`;
  };

  // Resolve Human-friendly Origin and Destination for a Trip
  const getCorridorEndpoints = (
    routeName: string,
    dir: TripDirection,
    routeObj?: Route
  ): { origin: string; destination: string } => {
    const campusName =
      store.getCampuses().find((c) => c.id === routeObj?.destinationCampusId || c.id === routeObj?.campusId)?.name ||
      store.getDefaultCampus()?.name ||
      "GEHU Campus";

    let cityStop = "City Corridor";
    if (routeName.includes(" to ")) {
      const parts = routeName.split(" to ");
      const rawOrigin = parts[0].replace(/^[A-Za-z0-9\s]+:\s*/, "").trim();
      const rawDest = parts[1].trim();
      cityStop = rawOrigin.toLowerCase().includes("gehu") || rawOrigin.toLowerCase().includes("campus")
        ? rawDest
        : rawOrigin;
    }

    if (dir === "HOME_TO_CAMPUS") {
      return { origin: cityStop, destination: campusName };
    }
    if (dir === "CAMPUS_TO_HOME") {
      return { origin: campusName, destination: cityStop };
    }
    return { origin: "Bhimtal Campus", destination: "Dehradun Campus" };
  };

  // Scoped Trips for active selected date
  const dateScopedTrips = useMemo(() => {
    if (selectedDate === "ALL") return trips;
    return trips.filter((t) => t.tripDate === selectedDate);
  }, [trips, selectedDate]);

  // KPI Computations for the active date
  const stats = useMemo(() => {
    const total = dateScopedTrips.length;
    const homeToCampus = dateScopedTrips.filter((t) => getTripDirection(t) === "HOME_TO_CAMPUS").length;
    const campusToHome = dateScopedTrips.filter((t) => getTripDirection(t) === "CAMPUS_TO_HOME").length;
    const campusToCampus = dateScopedTrips.filter((t) => getTripDirection(t) === "CAMPUS_TO_CAMPUS").length;
    const confirmedPassengers = bookings.filter((b) => b.status === "CONFIRMED" || b.status === "BOARDED").length;
    const totalCapacity = dateScopedTrips.reduce((acc, t) => {
      const b = buses.find((bus) => bus.id === t.busId);
      return acc + (b?.capacity || 40);
    }, 0);

    const activeBusIds = new Set(dateScopedTrips.map((t) => t.busId));
    const activeBusesCount = activeBusIds.size;
    const inProgressTripsCount = dateScopedTrips.filter((t) => t.status === "IN_PROGRESS").length;

    return {
      total,
      homeToCampus,
      campusToHome,
      campusToCampus,
      confirmedPassengers,
      totalCapacity,
      activeBusesCount,
      totalBusesCount: buses.length,
      inProgressTripsCount,
      utilizationRate: totalCapacity > 0 ? Math.round((confirmedPassengers / totalCapacity) * 100) : 0,
    };
  }, [dateScopedTrips, bookings, buses]);

  // Filtered trips for active feed view
  const filteredTrips = useMemo(() => {
    return dateScopedTrips.filter((trip) => {
      if (selectedShiftId !== "ALL" && trip.shiftId !== selectedShiftId) return false;
      const dir = getTripDirection(trip);
      if (selectedDirection !== "ALL" && dir !== selectedDirection) return false;
      if (selectedStatus !== "ALL" && trip.status !== selectedStatus) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const route = routes.find((r) => r.id === trip.routeId);
        const bus = buses.find((b) => b.id === trip.busId);
        const driver = staff.find((s) => s.id === trip.driverId);
        const conductor = staff.find((s) => s.id === trip.conductorId);

        const matches =
          trip.tripCode.toLowerCase().includes(q) ||
          (route?.name && route.name.toLowerCase().includes(q)) ||
          (route?.code && route.code.toLowerCase().includes(q)) ||
          (bus?.busNumber !== undefined && String(bus.busNumber).includes(q)) ||
          (bus?.registrationNo && bus.registrationNo.toLowerCase().includes(q)) ||
          (driver?.fullName && driver.fullName.toLowerCase().includes(q)) ||
          (conductor?.fullName && conductor.fullName.toLowerCase().includes(q));

        if (!matches) return false;
      }

      return true;
    });
  }, [dateScopedTrips, selectedShiftId, selectedDirection, selectedStatus, searchQuery, routes, buses, staff]);

  // Group Trips by Bus for Bus Explorer Mode
  const busExplorerData = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return buses
      .filter((bus) => {
        if (!query) return true;
        const matchesBus =
          String(bus.busNumber).includes(query) ||
          bus.registrationNo.toLowerCase().includes(query);
        const hasMatchingTrip = dateScopedTrips.some(
          (t) =>
            t.busId === bus.id &&
            (t.tripCode.toLowerCase().includes(query) ||
              routes.find((r) => r.id === t.routeId)?.name.toLowerCase().includes(query))
        );
        return matchesBus || hasMatchingTrip;
      })
      .map((bus) => {
        const busTrips = dateScopedTrips.filter((t) => t.busId === bus.id);
        const matchingTrips = busTrips.filter((t) => {
          if (selectedShiftId !== "ALL" && t.shiftId !== selectedShiftId) return false;
          if (selectedDirection === "ALL") return true;
          return getTripDirection(t) === selectedDirection;
        });

        const busBookings = bookings.filter((b) => busTrips.some((t) => t.id === b.tripId));
        const confirmedBookings = busBookings.filter(
          (b) => b.status === "CONFIRMED" || b.status === "BOARDED"
        ).length;

        const primaryDriver = busTrips[0]
          ? staff.find((s) => s.id === busTrips[0].driverId)
          : null;

        return {
          bus,
          trips: matchingTrips,
          allDateTrips: busTrips,
          confirmedBookings,
          primaryDriver,
        };
      })
      .sort((a, b) => {
        if (a.trips.length > 0 && b.trips.length === 0) return -1;
        if (a.trips.length === 0 && b.trips.length > 0) return 1;
        return a.bus.busNumber - b.bus.busNumber;
      });
  }, [buses, dateScopedTrips, selectedDirection, searchQuery, routes, bookings, staff]);

  // Delete Trip Handler
  const handleDeleteTrip = async (tripId: string, tripCode: string) => {
    const ok = await confirmDialog({
      title: `Cancel trip ${tripCode}?`,
      message: "The trip will be removed from the schedule.",
      confirmLabel: "Cancel trip",
      cancelLabel: "Keep trip",
      destructive: true,
    });
    if (!ok) return;
    try {
      await store.deleteTrip(tripId);
      setTrips(store.getTrips());
      showToast(`Trip ${tripCode} cancelled`);
    } catch (e: any) {
      toast("Could not cancel the trip: " + (e.message || "Unknown error"), { tone: "error" });
    }
  };

  // Quick Open Modal with pre-selected Bus
  const handleAddTripForBus = (busId: number) => {
    setNewTrip((prev) => ({
      ...prev,
      busId,
      tripDate: selectedDate === "ALL" ? todayDate : selectedDate,
    }));
    setIsAddTripOpen(true);
  };

  // Create Trip Handler
  const handleCreateTrip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTrip.routeId || newTrip.busId <= 0) {
      toast("Choose a route and a bus", { tone: "error" });
      return;
    }
    setIsSubmitting(true);
    try {
      const busObj = buses.find((b) => b.id === newTrip.busId);
      const routeObj = routes.find((r) => r.id === newTrip.routeId);
      const shiftObj = shifts.find((s) => s.id === newTrip.shiftId) || shifts[0];

      const busLabel = busObj ? `BUS${busObj.busNumber}` : "BUS";
      const cleanTime = (shiftObj?.startTime || "07:30").replace(":", "");
      const prefix =
        shiftObj?.direction === "HOME_TO_CAMPUS"
          ? "H2C"
          : shiftObj?.direction === "CAMPUS_TO_HOME"
          ? "C2H"
          : "C2C";

      const tripCode = `${prefix}-${routeObj?.code || "R"}-${busLabel}-${cleanTime}-${Math.floor(100 + Math.random() * 900)}`;

      await store.createTrip({
        tripCode,
        routeId: newTrip.routeId,
        busId: newTrip.busId,
        shiftId: newTrip.shiftId || shiftObj?.id || "",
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

      setTrips(store.getTrips());
      setIsAddTripOpen(false);
      showToast(`Trip scheduled at ${shiftObj?.startTime || "the departure time"}`);
    } catch (err: any) {
      toast("Could not schedule the trip: " + (err.message || "Unknown error"), { tone: "error" });
    } finally {
      setIsSubmitting(false);
    }
  };

  const ctx: TripsCtx = {
    buses,
    routes,
    shifts,
    staff,
    bookings,
    allocations,
    selectedDate,
    getTripDirection,
    getCorridorEndpoints,
    getCleanBusNumber,
    onDelete: handleDeleteTrip,
    onAllocate: setAllocatingTrip,
    onAddForBus: handleAddTripForBus,
    onScheduleNew: () => setIsAddTripOpen(true),
  };

  const chip = (selected: boolean) =>
    cn(
      "shrink-0 h-10 px-3 rounded-xl text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      selected ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground hover:text-foreground"
    );

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-16">
      <PageHeader
        title="Trips"
        description={`${dateScopedTrips.length} trips scheduled. Timetable, crew and bookings per run.`}
        actions={
          <>
            <Link
              href="/transport-admin/shifts"
              className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Clock aria-hidden className="w-4 h-4" />
              Shifts ({shifts.length})
            </Link>
            <Button onClick={() => setIsAddTripOpen(true)}>
              <Plus aria-hidden className="w-4 h-4" />
              Schedule trip
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Buses in use" value={stats.activeBusesCount} hint={`of ${stats.totalBusesCount} buses`} />
        <Stat label="Trips scheduled" value={stats.total} />
        <Stat label="Passengers booked" value={stats.confirmedPassengers} hint={`${stats.utilizationRate}% of seats`} />
        <Stat label="In progress" value={stats.inProgressTripsCount} hint="trips running now" />
      </div>

      <Card className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 pb-4 border-b border-border">
          <div className="min-w-0 space-y-1.5">
            <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
              <CalendarDays aria-hidden className="w-4 h-4 text-primary" />
              Date
            </p>
            <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 py-1" role="group" aria-label="Trip date">
              <button type="button" aria-pressed={selectedDate === todayDate} onClick={() => setSelectedDate(todayDate)} className={chip(selectedDate === todayDate)}>
                Today ({todayDate}) · <span className="tabular-nums">{trips.filter((t) => t.tripDate === todayDate).length}</span>
              </button>
              {availableDates
                .filter((d) => d !== todayDate)
                .slice(0, 3)
                .map((d) => (
                  <button key={d} type="button" aria-pressed={selectedDate === d} onClick={() => setSelectedDate(d)} className={chip(selectedDate === d)}>
                    {d} · <span className="tabular-nums">{trips.filter((t) => t.tripDate === d).length}</span>
                  </button>
                ))}
              <button type="button" aria-pressed={selectedDate === "ALL"} onClick={() => setSelectedDate("ALL")} className={chip(selectedDate === "ALL")}>
                All dates · <span className="tabular-nums">{trips.length}</span>
              </button>
            </div>
          </div>
          <Field label="Pick a date" className="w-full sm:max-w-[12rem]">
            <Input
              type="date"
              value={selectedDate === "ALL" ? "" : selectedDate}
              onChange={(e) => {
                if (e.target.value) setSelectedDate(e.target.value);
              }}
            />
          </Field>
        </div>

        <div className="space-y-1.5 pb-4 border-b border-border min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Clock aria-hidden className="w-4 h-4 text-primary" />
            Shift
          </p>
          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 py-1" role="group" aria-label="Shift">
            <button type="button" aria-pressed={selectedShiftId === "ALL"} onClick={() => setSelectedShiftId("ALL")} className={chip(selectedShiftId === "ALL")}>
              All shifts · <span className="tabular-nums">{dateScopedTrips.length}</span>
            </button>
            {shifts.map((s) => {
              const shiftCount = dateScopedTrips.filter((t) => t.shiftId === s.id).length;
              return (
                <button key={s.id} type="button" aria-pressed={selectedShiftId === s.id} onClick={() => setSelectedShiftId(s.id)} className={chip(selectedShiftId === s.id)}>
                  {s.name}
                  {s.startTime && <span className="tabular-nums"> ({s.startTime})</span>} · <span className="tabular-nums">{shiftCount}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 min-w-0">
          <Segmented
            label="Direction"
            value={selectedDirection}
            onChange={setSelectedDirection}
            options={[
              { value: "ALL", label: `All (${stats.total})` },
              { value: "HOME_TO_CAMPUS", label: `Inbound (${stats.homeToCampus})` },
              { value: "CAMPUS_TO_HOME", label: `Outbound (${stats.campusToHome})` },
              { value: "CAMPUS_TO_CAMPUS", label: `Inter-campus (${stats.campusToCampus})` },
            ]}
            className="min-w-0"
          />
          <div className="flex items-center gap-2 flex-wrap">
            <Segmented
              label="View"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: "FEED", label: "Trips" },
                { value: "BUS_EXPLORER", label: "By bus" },
              ]}
            />
            {viewMode === "FEED" && (
              <div className="hidden sm:flex items-center gap-1" role="group" aria-label="Layout">
                <button
                  type="button"
                  aria-pressed={feedLayout === "CARDS"}
                  aria-label="Card layout"
                  title="Card layout"
                  onClick={() => setFeedLayout("CARDS")}
                  className={cn(chip(feedLayout === "CARDS"), "w-10 px-0 inline-flex items-center justify-center")}
                >
                  <LayoutGrid aria-hidden className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-pressed={feedLayout === "TABLE"}
                  aria-label="Table layout"
                  title="Table layout"
                  onClick={() => setFeedLayout("TABLE")}
                  className={cn(chip(feedLayout === "TABLE"), "w-10 px-0 inline-flex items-center justify-center")}
                >
                  <TableIcon aria-hidden className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        <Field label="Search trips">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Bus, plate, route, driver, conductor or trip code"
              autoComplete="off"
              className="pl-9"
            />
          </div>
        </Field>
      </Card>

      {viewMode === "FEED" && <TransportAdminTripsFeed trips={filteredTrips} totalForDate={dateScopedTrips.length} layout={feedLayout} ctx={ctx} />}

      {viewMode === "BUS_EXPLORER" && <TransportAdminTripsBusExplorer data={busExplorerData} ctx={ctx} />}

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
        showToast={showToast}
        onClose={() => {
          setAllocatingTrip(null);
          setStudentSearch("");
        }}
      />
    </div>
  );
}

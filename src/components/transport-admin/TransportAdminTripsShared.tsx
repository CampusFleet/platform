"use client";

import React from "react";
import { Building2, Home, Shuffle } from "lucide-react";
import { formatTime } from "@/lib/utils";
import { isTripCutoffPassed } from "@/lib/time-manager";
import type { Booking, Bus, Route, Shift, SpecialShiftAllocation, Staff, Trip, TripDirection } from "@/lib/types";
import { Badge, cn } from "@/components/ui";

/** Everything the trip list / explorer / sheets need from TransportAdminTripsView (state and helpers stay there). */
export interface TripsCtx {
  buses: Bus[];
  routes: Route[];
  shifts: Shift[];
  staff: Staff[];
  bookings: Booking[];
  allocations: SpecialShiftAllocation[];
  selectedDate: string;
  getTripDirection: (trip: Trip) => TripDirection;
  getCorridorEndpoints: (routeName: string, dir: TripDirection, routeObj?: Route) => { origin: string; destination: string };
  getCleanBusNumber: (busNumber: number) => string;
  onDelete: (tripId: string, tripCode: string) => void;
  onAllocate: (trip: Trip) => void;
  onAddForBus: (busId: number) => void;
  onScheduleNew: () => void;
}

/** Same lookups (including the existing fallbacks) the original view used for each feed row. */
export function resolveTrip(trip: Trip, ctx: TripsCtx) {
  const { buses, routes, shifts, staff, bookings } = ctx;
  // A trip whose bus/route/shift no longer exists shows "not set"; it must never borrow another record's data.
  const foundBus = buses.find((b) => b.id === trip.busId);
  const foundRoute = routes.find((r) => r.id === trip.routeId);
  const foundShift = shifts.find((sh) => sh.id === trip.shiftId);
  const bus: any = foundBus || { busNumber: null, capacity: 0, registrationNo: "" };
  const route: any = foundRoute || { name: "Route not set", code: "" };
  const shift: any = foundShift || { name: "Shift not set", startTime: null, bookingCutoffMins: 0 };
  const missing = { bus: !foundBus, route: !foundRoute, shift: !foundShift };
  const driver = staff.find((st) => st.id === trip.driverId);
  const conductor = staff.find((st) => st.id === trip.conductorId);
  const tripBookings = bookings.filter((b) => b.tripId === trip.id);
  const confirmedCount = tripBookings.filter((b) => b.status === "CONFIRMED" || b.status === "BOARDED").length;
  const waitlistCount = tripBookings.filter((b) => b.status === "WAITLISTED").length;
  const dir = ctx.getTripDirection(trip);
  const departureTime = shift?.startTime || "Not set";
  const displayBusNumber = foundBus ? ctx.getCleanBusNumber(bus.busNumber) : "Bus not set";
  const endpoints = ctx.getCorridorEndpoints(route.name, dir, route);
  const isCutoff = foundShift ? isTripCutoffPassed(trip, shift) : false;
  const capacity = Number(bus.capacity) || 0;
  const loadPct = capacity > 0 ? Math.round((confirmedCount / capacity) * 100) : 0;
  return { bus, route, shift, driver, conductor, confirmedCount, waitlistCount, dir, departureTime, displayBusNumber, endpoints, isCutoff, capacity, loadPct, missing };
}

export const dirLabel = (dir: TripDirection) =>
  dir === "HOME_TO_CAMPUS" ? "Inbound" : dir === "CAMPUS_TO_HOME" ? "Outbound" : "Inter-campus";

export function DirectionBadge({ dir }: { dir: TripDirection }) {
  const Icon = dir === "HOME_TO_CAMPUS" ? Home : dir === "CAMPUS_TO_HOME" ? Building2 : Shuffle;
  const tone = dir === "HOME_TO_CAMPUS" ? "green" : dir === "CAMPUS_TO_HOME" ? "blue" : "neutral";
  return (
    <Badge tone={tone}>
      <Icon aria-hidden className="w-3.5 h-3.5" />
      {dirLabel(dir)}
    </Badge>
  );
}

const STATUS: Record<string, { label: string; tone: "neutral" | "blue" | "green" | "amber" | "red"; dot?: boolean }> = {
  SCHEDULED: { label: "Scheduled", tone: "neutral" },
  IN_PROGRESS: { label: "In progress", tone: "green", dot: true },
  COMPLETED: { label: "Completed", tone: "blue" },
  CANCELLED: { label: "Cancelled", tone: "red" },
  DELAYED: { label: "Delayed", tone: "amber" },
};

export function TripStatusBadge({ status }: { status: string }) {
  const s = STATUS[status] || { label: status ? status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, " ") : "Not set", tone: "neutral" as const };
  return (
    <Badge tone={s.tone} dot={s.dot}>
      {s.label}
    </Badge>
  );
}

export function LoadBar({ count, capacity, className }: { count: number; capacity: number; className?: string }) {
  const pct = Math.min(100, (count / (capacity || 40)) * 100);
  const full = count >= (capacity || 40);
  return (
    <div
      role="meter"
      aria-label="Seats booked"
      aria-valuemin={0}
      aria-valuemax={capacity}
      aria-valuenow={count}
      className={cn("w-full h-1.5 bg-subtle rounded-full overflow-hidden", className)}
    >
      <div className={cn("h-full rounded-full transition-all", full ? "bg-warning" : "bg-primary")} style={{ width: `${pct}%` }} />
    </div>
  );
}

export const firstName = (fullName?: string) => (fullName ? fullName.split(" ")[0] : "Not assigned");

export { formatTime };

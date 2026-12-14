"use client";

import React from "react";
import { ArrowRight, BusFront, Clock, GraduationCap, Navigation, Plus, Trash2 } from "lucide-react";
import type { Bus, Staff, Trip } from "@/lib/types";
import { isTripCutoffPassed } from "@/lib/time-manager";
import { Badge, Button, Card, EmptyState, IconButton } from "@/components/ui";
import { DirectionBadge, LoadBar, TripStatusBadge, TripsCtx, firstName, formatTime, resolveTrip } from "./TransportAdminTripsShared";

function TripCard({ trip, ctx }: { trip: Trip; ctx: TripsCtx }) {
  const t = resolveTrip(trip, ctx);
  const special = trip.isSpecial || t.shift?.isSpecial;
  return (
    <li className="min-w-0">
      <Card className="h-full flex flex-col justify-between gap-3">
        <div className="space-y-3 min-w-0">
          <div className="flex items-start justify-between gap-2 min-w-0">
            <div className="min-w-0">
              <p className="text-2xl font-bold tabular-nums text-foreground">{formatTime(t.departureTime)}</p>
              <p className="text-xs text-muted-foreground truncate">{t.shift?.name || "Shift not set"}</p>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap justify-end">
              <DirectionBadge dir={t.dir} />
              {trip.isSpecial && <Badge tone="amber">Special</Badge>}
              <IconButton
                label={`Cancel trip ${trip.tripCode}`}
                icon={<Trash2 className="w-4 h-4" />}
                className="text-danger hover:bg-danger-soft"
                onClick={() => ctx.onDelete(trip.id, trip.tripCode)}
              />
            </div>
          </div>

          <div className="min-w-0">
            <p className="flex items-center gap-2 text-sm font-semibold text-foreground min-w-0">
              <span className="truncate">{t.endpoints.origin}</span>
              <ArrowRight aria-label="to" className="w-4 h-4 text-muted-foreground shrink-0" />
              <span className="truncate">{t.endpoints.destination}</span>
            </p>
            <p className="text-xs font-mono text-muted-foreground truncate">Ref: {trip.tripCode}</p>
          </div>

          <dl className="grid grid-cols-1 gap-1 text-xs">
            <div className="flex items-center gap-1.5 min-w-0">
              <BusFront aria-hidden className="w-4 h-4 text-primary shrink-0" />
              <dt className="sr-only">Bus</dt>
              <dd className="font-medium text-foreground truncate">
                {t.displayBusNumber}
                {t.bus.registrationNo && <span className="text-muted-foreground font-mono"> ({t.bus.registrationNo})</span>}
              </dd>
            </div>
            <div className="flex gap-1.5 min-w-0">
              <dt className="text-muted-foreground">Driver:</dt>
              <dd className="font-medium text-foreground truncate">{firstName(t.driver?.fullName)}</dd>
              <dt className="text-muted-foreground ml-2">Conductor:</dt>
              <dd className="font-medium text-foreground truncate">{firstName(t.conductor?.fullName)}</dd>
            </div>
          </dl>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                Booked <strong className="text-foreground tabular-nums">{t.confirmedCount}</strong> / <span className="tabular-nums">{t.bus.capacity}</span> seats
              </span>
              <span className="text-muted-foreground tabular-nums">{t.loadPct}%</span>
            </div>
            <LoadBar count={t.confirmedCount} capacity={t.bus.capacity} />
          </div>
        </div>

        <div className="pt-3 border-t border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground min-w-0">
            <TripStatusBadge status={trip.status} />
            <span>{t.missing.shift ? "Booking time not set" : t.isCutoff ? "Booking closed" : `Booking closes ${t.shift?.bookingCutoffMins ?? 30} min before`}</span>
          </div>
          {special && (
            <Button size="sm" variant="secondary" className="h-11 sm:h-9" onClick={() => ctx.onAllocate(trip)}>
              <GraduationCap aria-hidden className="w-4 h-4" />
              Allocate ({ctx.allocations.filter((a) => a.shiftId === trip.shiftId).length})
            </Button>
          )}
        </div>
      </Card>
    </li>
  );
}

function TripsTable({ trips, ctx }: { trips: Trip[]; ctx: TripsCtx }) {
  return (
    <Card className="p-0 sm:p-0 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-subtle border-b border-border text-xs font-medium text-muted-foreground">
            <tr>
              <th scope="col" className="py-3 px-4 font-medium">Departure</th>
              <th scope="col" className="py-3 px-4 font-medium">Direction</th>
              <th scope="col" className="py-3 px-4 font-medium">Route</th>
              <th scope="col" className="py-3 px-4 font-medium">Bus</th>
              <th scope="col" className="py-3 px-4 font-medium">Crew</th>
              <th scope="col" className="py-3 px-4 font-medium">Bookings</th>
              <th scope="col" className="py-3 px-4 font-medium">Status</th>
              <th scope="col" className="py-3 px-4 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border text-foreground">
            {trips.map((trip) => {
              const t = resolveTrip(trip, ctx);
              return (
                <tr key={trip.id} className="hover:bg-subtle/60 transition-colors">
                  <td className="py-3 px-4">
                    <div className="font-semibold tabular-nums">{formatTime(t.departureTime)}</div>
                    <div className="text-xs text-muted-foreground">{t.shift?.name}</div>
                  </td>
                  <td className="py-3 px-4">
                    <DirectionBadge dir={t.dir} />
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-1.5 font-medium">
                      <span>{t.endpoints.origin}</span>
                      <ArrowRight aria-label="to" className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      <span>{t.endpoints.destination}</span>
                    </div>
                    <div className="text-xs text-muted-foreground font-mono">{trip.tripCode}</div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-medium">{t.displayBusNumber}</div>
                    {t.bus.registrationNo && <div className="text-xs font-mono text-muted-foreground">{t.bus.registrationNo}</div>}
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <div>
                      <span className="text-muted-foreground">Driver:</span> <span className="font-medium">{firstName(t.driver?.fullName)}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Conductor:</span> <span className="font-medium">{firstName(t.conductor?.fullName)}</span>
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-medium tabular-nums">
                      {t.confirmedCount} / {t.bus.capacity}
                    </div>
                    <LoadBar count={t.confirmedCount} capacity={t.bus.capacity} className="w-16 mt-1" />
                  </td>
                  <td className="py-3 px-4">
                    <TripStatusBadge status={trip.status} />
                    <div className="text-xs text-muted-foreground mt-1">
                      {t.missing.shift ? "Not set" : t.isCutoff ? "Booking closed" : `Closes ${t.shift?.bookingCutoffMins ?? 30} min before`}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-end gap-2">
                      {(trip.isSpecial || t.shift?.isSpecial) && (
                        <Button size="sm" variant="secondary" onClick={() => ctx.onAllocate(trip)}>
                          Allocate
                        </Button>
                      )}
                      <IconButton
                        size="sm"
                        label={`Cancel trip ${trip.tripCode}`}
                        icon={<Trash2 className="w-4 h-4" />}
                        className="text-danger hover:bg-danger-soft"
                        onClick={() => ctx.onDelete(trip.id, trip.tripCode)}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** Dispatch feed: cards, or a table from `sm` up (phones always get cards). */
export function TransportAdminTripsFeed({
  trips,
  totalForDate,
  layout,
  ctx,
}: {
  trips: Trip[];
  totalForDate: number;
  layout: "CARDS" | "TABLE";
  ctx: TripsCtx;
}) {
  const cards = (
    <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {trips.map((trip) => (
        <TripCard key={trip.id} trip={trip} ctx={ctx} />
      ))}
    </ul>
  );
  return (
    <section aria-label="Trips" className="space-y-3">
      <p className="text-xs text-muted-foreground" aria-live="polite">
        Showing {trips.length} of {totalForDate} trips {ctx.selectedDate !== "ALL" && `for ${ctx.selectedDate}`}
      </p>

      {trips.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Navigation className="w-6 h-6" />}
            title="No trips found"
            action={
              <Button onClick={ctx.onScheduleNew}>
                <Plus aria-hidden className="w-4 h-4" />
                Schedule trip
              </Button>
            }
          >
            No trips match the current date, shift, direction or search. Change a filter or schedule a new trip.
          </EmptyState>
        </Card>
      ) : layout === "CARDS" ? (
        cards
      ) : (
        <>
          <div className="sm:hidden">{cards}</div>
          <div className="hidden sm:block">
            <TripsTable trips={trips} ctx={ctx} />
          </div>
        </>
      )}
    </section>
  );
}

/** Bus explorer: every bus with its trips for the selected date. */
export function TransportAdminTripsBusExplorer({
  data,
  ctx,
}: {
  data: { bus: Bus; trips: Trip[]; allDateTrips: Trip[]; confirmedBookings: number; primaryDriver: Staff | null | undefined }[];
  ctx: TripsCtx;
}) {
  const { routes, shifts, bookings, selectedDate } = ctx;
  return (
    <section aria-labelledby="bus-explorer-title" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 id="bus-explorer-title" className="text-base font-semibold text-foreground">
            Buses
          </h2>
          <p className="text-sm text-muted-foreground">Every bus and its trips for {selectedDate === "ALL" ? "all dates" : selectedDate}.</p>
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">Showing {data.length} buses</span>
      </div>

      {data.length === 0 && (
        <Card>
          <EmptyState icon={<BusFront className="w-6 h-6" />} title="No buses match">
            Change the search to see more buses.
          </EmptyState>
        </Card>
      )}

      <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {data.map(({ bus, trips: busTrips, confirmedBookings, primaryDriver }) => {
          const isBusActive = bus.status === "ACTIVE";
          return (
            <li key={bus.id} className="min-w-0">
              <Card className="h-full flex flex-col justify-between gap-4">
                <div className="space-y-4 min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-foreground truncate">Bus {bus.busNumber}</h3>
                      <p className="text-xs font-mono text-muted-foreground truncate">{bus.registrationNo || "Registration not set"}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge tone={isBusActive ? "green" : "neutral"}>{isBusActive ? "Active" : bus.status ? bus.status.charAt(0) + bus.status.slice(1).toLowerCase() : "Not set"}</Badge>
                      <span className="text-xs text-muted-foreground tabular-nums">{bus.capacity} seats</span>
                    </div>
                  </div>

                  <dl className="p-3 bg-subtle rounded-xl grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Driver</dt>
                      <dd className="text-sm font-medium text-foreground truncate">{primaryDriver?.fullName || "Not assigned"}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">GPS device</dt>
                      <dd className="text-sm font-mono text-foreground truncate">{bus.gpsDeviceId ? `#${bus.gpsDeviceId}` : "Not set"}</dd>
                    </div>
                  </dl>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1 font-medium text-foreground">
                        <Clock aria-hidden className="w-4 h-4 text-primary" />
                        Trips ({busTrips.length})
                      </span>
                      {busTrips.length > 0 && <span className="text-muted-foreground tabular-nums">{confirmedBookings} bookings</span>}
                    </div>

                    {busTrips.length === 0 ? (
                      <p className="p-3 rounded-xl border border-dashed border-border text-center text-xs text-muted-foreground">
                        No trips for this bus on {selectedDate === "ALL" ? "today" : selectedDate}.
                      </p>
                    ) : (
                      <ul className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                        {busTrips.map((trip) => {
                          const route = routes.find((r) => r.id === trip.routeId);
                          const shift = shifts.find((sh) => sh.id === trip.shiftId);
                          const dir = ctx.getTripDirection(trip);
                          const tripBookings = bookings.filter((b) => b.tripId === trip.id);
                          const confirmedCount = tripBookings.filter((b) => b.status === "CONFIRMED" || b.status === "BOARDED").length;
                          const departureTime = shift?.startTime || "07:30";
                          const endpoints = ctx.getCorridorEndpoints(route?.name || "University Corridor", dir, route);
                          const isCutoff = isTripCutoffPassed(trip, shift);
                          return (
                            <li key={trip.id} className="p-3 rounded-xl border border-border space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <DirectionBadge dir={dir} />
                                <span className="text-sm font-semibold tabular-nums text-foreground">{formatTime(departureTime)}</span>
                              </div>
                              <p className="text-sm font-medium text-foreground truncate">
                                {endpoints.origin} → {endpoints.destination}
                              </p>
                              <div className="space-y-1">
                                <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
                                  <span>
                                    Booked {confirmedCount} / {bus.capacity}
                                  </span>
                                  <span>{Math.round((confirmedCount / (bus.capacity || 40)) * 100)}%</span>
                                </div>
                                <LoadBar count={confirmedCount} capacity={bus.capacity} />
                              </div>
                              <div className="flex items-center justify-between gap-2 pt-1 border-t border-border">
                                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground min-w-0">
                                  <TripStatusBadge status={trip.status} />
                                  <span>{isCutoff ? "Cutoff passed" : `Closes ${shift?.bookingCutoffMins ?? 30} min before`}</span>
                                </div>
                                <IconButton
                                  label={`Cancel trip ${trip.tripCode}`}
                                  icon={<Trash2 className="w-4 h-4" />}
                                  className="text-danger hover:bg-danger-soft"
                                  onClick={() => ctx.onDelete(trip.id, trip.tripCode)}
                                />
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>

                <Button variant="secondary" block onClick={() => ctx.onAddForBus(bus.id)}>
                  <Plus aria-hidden className="w-4 h-4" />
                  Schedule trip for bus {bus.busNumber}
                </Button>
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

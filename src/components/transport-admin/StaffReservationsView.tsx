"use client";

import React, { useEffect, useState } from "react";
import { store } from "@/lib/client-store";
import { formatDate } from "@/lib/utils";
import { CalendarCheck, Search } from "lucide-react";
import type { Booking, Student, Trip, Bus, Stop } from "@/lib/types";
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, Segmented, useConfirm, useToast } from "@/components/ui";

export interface StaffReservationsProps {
  initialBookings?: Booking[];
  initialStudents?: Student[];
  initialTrips?: Trip[];
  initialBuses?: Bus[];
  initialStops?: Stop[];
}

const STATUS_FILTERS = [
  { value: "ALL", label: "All" },
  { value: "CONFIRMED", label: "Confirmed" },
  { value: "BOARDED", label: "Boarded" },
  { value: "CANCELLED", label: "Cancelled" },
];

function statusBadge(status: string) {
  if (status === "CONFIRMED") return <Badge tone="blue">Confirmed</Badge>;
  if (status === "BOARDED") return <Badge tone="green">Boarded</Badge>;
  if (status === "CANCELLED") return <Badge>Cancelled</Badge>;
  const lower = (status || "Not set").replace(/_/g, " ").toLowerCase();
  return <Badge>{lower.charAt(0).toUpperCase() + lower.slice(1)}</Badge>;
}

export default function StaffReservationsView({
  initialBookings = [],
  initialStudents = [],
  initialTrips = [],
  initialBuses = [],
  initialStops = [],
}: StaffReservationsProps = {}) {
  const [bookings, setBookings] = useState<Booking[]>(() => initialBookings.length > 0 ? initialBookings : store.getBookings());
  const [students, setStudents] = useState<Student[]>(() => initialStudents.length > 0 ? initialStudents : store.getStudents());
  const [trips, setTrips] = useState<Trip[]>(() => initialTrips.length > 0 ? initialTrips : store.getTrips());
  const [buses, setBuses] = useState<Bus[]>(() => initialBuses.length > 0 ? initialBuses : store.getBuses());
  const [stops, setStops] = useState<Stop[]>(() => initialStops.length > 0 ? initialStops : store.getStops());
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const toast = useToast();
  const confirm = useConfirm();

  useEffect(() => {
    const unsub = store.subscribe(() => {
      setBookings(store.getBookings());
      setStudents(store.getStudents());
      setTrips(store.getTrips());
      setBuses(store.getBuses());
      setStops(store.getStops());
    });
    return unsub;
  }, []);

  const handleCancelAndPromote = async (bookingId: string, label: string) => {
    const ok = await confirm({
      title: "Cancel this reservation?",
      message: `${label}. The seat goes back to the bus and the next student on the waitlist is promoted.`,
      confirmLabel: "Cancel reservation",
      cancelLabel: "Keep",
      destructive: true,
    });
    if (!ok) return;
    setCancellingId(bookingId);
    try {
      const res = await store.cancelBooking(bookingId);
      toast(res.message, { tone: res.success === false ? "error" : "success" });
    } finally {
      setCancellingId(null);
    }
  };

  const filteredBookings = bookings.filter(b => {
    const s = students.find(stud => stud.id === b.studentId);
    const matchesSearch =
      s?.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.bookingCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.seatNumber?.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus = statusFilter === "ALL" || b.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const rows = filteredBookings.map(b => {
    const s = students.find(stud => stud.id === b.studentId);
    const stop = stops.find(st => st.id === b.boardingStopId);
    const trip = trips.find(t => t.id === b.tripId);
    const bus = buses.find(busItem => busItem.id === (b.busId || trip?.busId));
    return { b, s, stop, bus };
  });

  const thClass = "p-3 text-xs font-medium text-muted-foreground";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Seat reservations"
        description="Check student seat bookings, bus allocations and cancellations."
      />

      <Card className="space-y-3">
        <Field label="Search" className="sm:max-w-sm">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              type="search"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Booking code, name or seat"
              autoComplete="off"
              className="pl-9"
            />
          </div>
        </Field>
        <Segmented label="Filter by status" value={statusFilter} onChange={setStatusFilter} options={STATUS_FILTERS} />
      </Card>

      <Card className="p-0 sm:p-0 overflow-hidden">
        {rows.length === 0 ? (
          <EmptyState icon={<CalendarCheck className="w-6 h-6" />} title="No reservations found">
            {bookings.length === 0 ? "Bookings appear here once students reserve seats." : "Try another search or status."}
          </EmptyState>
        ) : (
          <>
            <ul className="sm:hidden divide-y divide-border">
              {rows.map(({ b, s, stop, bus }) => (
                <li key={b.id} className="p-4 space-y-2 min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground truncate">{s?.fullName || "Name not set"}</p>
                      <p className="text-xs text-muted-foreground font-mono truncate">{b.bookingCode}</p>
                    </div>
                    {statusBadge(b.status)}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    <dt className="text-muted-foreground">Bus</dt>
                    <dd className="text-foreground truncate">{bus?.busNumber ? `Bus ${bus.busNumber}` : "Not set"}</dd>
                    <dt className="text-muted-foreground">Stop</dt>
                    <dd className="text-foreground truncate">{stop?.name || "Not set"}</dd>
                    <dt className="text-muted-foreground">Seat</dt>
                    <dd className="text-foreground font-mono">{b.seatNumber || "Not set"}</dd>
                    <dt className="text-muted-foreground">Booked</dt>
                    <dd className="text-foreground">{formatDate(b.createdAt)}</dd>
                  </dl>
                  {b.status === "CONFIRMED" && (
                    <Button
                      variant="secondary"
                      block
                      className="text-danger"
                      loading={cancellingId === b.id}
                      onClick={() => handleCancelAndPromote(b.id, `${s?.fullName || "Student"} · seat ${b.seatNumber || "not set"}`)}
                    >
                      Cancel reservation
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-subtle border-b border-border">
                  <tr>
                    <th className={thClass}>Booking code</th>
                    <th className={thClass}>Student</th>
                    <th className={thClass}>Bus</th>
                    <th className={thClass}>Stop</th>
                    <th className={thClass}>Seat</th>
                    <th className={thClass}>Status</th>
                    <th className={thClass}>Booked</th>
                    <th className={`${thClass} text-right`}>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map(({ b, s, stop, bus }) => (
                    <tr key={b.id} className="hover:bg-subtle/50">
                      <td className="p-3 font-mono font-semibold text-primary">{b.bookingCode}</td>
                      <td className="p-3 font-semibold text-foreground">{s?.fullName || "Not set"}</td>
                      <td className="p-3">
                        <div className="font-medium text-foreground">{bus?.busNumber || "Not set"}</div>
                        {(bus?.registrationNo || b.busId) && (
                          <div className="text-xs font-mono text-muted-foreground">{bus?.registrationNo || b.busId}</div>
                        )}
                      </td>
                      <td className="p-3 text-foreground">{stop?.name || "Not set"}</td>
                      <td className="p-3 font-mono font-semibold tabular-nums">{b.seatNumber || "Not set"}</td>
                      <td className="p-3">{statusBadge(b.status)}</td>
                      <td className="p-3 text-muted-foreground">{formatDate(b.createdAt)}</td>
                      <td className="p-3 text-right">
                        {b.status === "CONFIRMED" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            className="text-danger"
                            loading={cancellingId === b.id}
                            onClick={() => handleCancelAndPromote(b.id, `${s?.fullName || "Student"} · seat ${b.seatNumber || "not set"}`)}
                          >
                            Cancel reservation
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

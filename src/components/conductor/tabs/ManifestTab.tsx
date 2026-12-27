"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, BellRing, CheckCircle2, Phone, QrCode, RotateCcw, Users, VolumeX, X } from "lucide-react";
import { Booking, Student, Stop, Bus, Route, Shift } from "@/lib/types";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { useConductorContext, type EnrichedPassenger, type BusDepartureAlert } from "../ConductorContext";
import { GateOccupancyCard } from "../GateOccupancyCard";
import { RollCallCard } from "../RollCallCard";
import { RfidWarnings } from "../RfidWarnings";
import { Alert, Badge, Button, Card, EmptyState, Field, IconButton, Input, PageHeader, Segmented, Sheet, Stat, Textarea, cn } from "@/components/ui";
import { linkButton, THUMB_BAR, THUMB_BAR_INNER, THUMB_BAR_SPACER } from "../crewStyles";
import { useAutoTour } from "@/components/tour/TourProvider";
import { CONDUCTOR_MANIFEST_TOUR_ID, conductorManifestTourSteps } from "@/lib/tours/conductor";

interface ManifestTabProps {
  tripBookings: (EnrichedPassenger | Booking)[];
  students: Student[];
  stops: Stop[];
  bus?: Bus;
  route?: Route;
  shift?: Shift;
  boardedCount: number;
  pendingCount: number;
  waitlistCount: number;
  roamingCount: number;
  onboardConfirmedCount?: number;
  runningCount?: number;
  outsideCount?: number;
  activeDepartureAlert?: BusDepartureAlert | null;
  onTriggerDepartureAlert?: (customMessage?: string) => Promise<boolean>;
  onDismissDepartureAlert?: () => Promise<boolean>;
  onMarkAttendance: (studentId: string, status: "BOARDED" | "ABSENT" | "NO_SHOW") => void;
  onMarkRoamingHold?: (studentId: string, bookingId: string) => void;
  onRefresh?: () => void;
  isSyncing?: boolean;
}

type StatusFilter = "ALL" | "AWAITING" | "BOARDED" | "WAITLIST" | "ROAMING";

function boardedVia(u: string) {
  const m = u.toUpperCase();
  if (m.includes("FACE") || m.includes("BIOMETRIC")) return "Face ID";
  if (m.includes("DYNAMIC") || m.includes("QR")) return "QR";
  if (m.includes("RFID")) return "RFID card";
  return u;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function ManifestTab({
  tripBookings,
  students,
  stops,
  bus,
  route,
  shift,
  boardedCount,
  pendingCount,
  waitlistCount,
  roamingCount,
  onboardConfirmedCount = 0,
  runningCount = 0,
  outsideCount,
  activeDepartureAlert,
  onTriggerDepartureAlert,
  onDismissDepartureAlert,
  onMarkAttendance,
}: ManifestTabProps) {
  const { duty } = useConductorContext();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [selectedStopId, setSelectedStopId] = useState("ALL");
  const [recallOpen, setRecallOpen] = useState(false);
  const [recallMessage, setRecallMessage] = useState("");
  const [sendingRecall, setSendingRecall] = useState(false);
  useAutoTour(CONDUCTOR_MANIFEST_TOUR_ID, conductorManifestTourSteps, true);

  const studentMap = useMemo(() => {
    const map = new Map<string, Student>();
    students.forEach((s) => {
      if (s.id) map.set(s.id, s);
      if (s.userId) map.set(s.userId, s);
    });
    return map;
  }, [students]);

  const stopMap = useMemo(() => new Map(stops.map((s) => [s.id, s] as const)), [stops]);

  // Teachers are identified from the duty manifest (EnrichedPassenger has no `kind`).
  const teacherIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of duty?.manifest || []) if (p.kind === "TEACHER") ids.add(p.reservationId).add(p.studentId);
    return ids;
  }, [duty]);

  const stopSummaries = useMemo(() => {
    const counts: Record<string, { id: string; name: string; total: number; boarded: number }> = {};
    tripBookings.forEach((b) => {
      const id = b.boardingStopId || "";
      if (!id) return;
      counts[id] ??= { id, name: stopMap.get(id)?.name || (b as EnrichedPassenger).boardingStopName || "Not set", total: 0, boarded: 0 };
      counts[id].total += 1;
      if (b.status === "BOARDED") counts[id].boarded += 1;
    });
    return Object.values(counts);
  }, [tripBookings, stopMap]);

  const filteredPassengers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tripBookings.filter((b) => {
      const s = (b as EnrichedPassenger).student || studentMap.get(b.studentId);
      if (selectedStopId !== "ALL" && b.boardingStopId !== selectedStopId) return false;
      if (statusFilter === "BOARDED" && b.status !== "BOARDED") return false;
      if (statusFilter === "AWAITING" && b.status !== "CONFIRMED") return false;
      if (statusFilter === "WAITLIST" && b.status !== "WAITLISTED") return false;
      if (statusFilter === "ROAMING" && b.roamingStatus !== "ROAMING") return false;
      if (!q) return true;
      const e = b as any;
      return [s?.fullName || e.fullName, s?.studentIdCode || e.studentIdCode, s?.phone, b.seatNumber || e.seatCode, stopMap.get(b.boardingStopId || "")?.name, s?.department]
        .some((v) => (v || "").toLowerCase().includes(q));
    });
  }, [tripBookings, selectedStopId, statusFilter, searchQuery, studentMap, stopMap]);

  const stopName = (b: EnrichedPassenger | Booking) =>
    stopMap.get(b.boardingStopId || "")?.name || (b as EnrichedPassenger).boardingStopName || "";
  const capacity = bus?.capacity || 0;
  const occupancy = capacity ? Math.min(100, Math.round((boardedCount / capacity) * 100)) : null;
  const load = occupancy == null ? null : occupancy >= 90 ? { tone: "red" as const, label: "Full", bar: "bg-danger" } : occupancy >= 70 ? { tone: "amber" as const, label: "Busy", bar: "bg-warning" } : { tone: "green" as const, label: "Normal", bar: "bg-success" };
  const outside = outsideCount !== undefined ? outsideCount : pendingCount;
  const filtersOn = selectedStopId !== "ALL" || statusFilter !== "ALL" || !!searchQuery;

  const sendRecall = async () => {
    setSendingRecall(true);
    if (onTriggerDepartureAlert) await onTriggerDepartureAlert(recallMessage);
    setSendingRecall(false);
    setRecallOpen(false);
  };

  const openRecall = () => {
    setRecallMessage(`${bus?.busNumber ? `Bus ${bus.busNumber}` : "Your bus"} is about to leave. Please come back and confirm you are on board.`);
    setRecallOpen(true);
  };

  return (
    <div className="space-y-4">
      {bus?.id ? <RfidWarnings busId={Number(bus.id)} /> : null}
      <PageHeader
        title="Passenger manifest"
        description={[bus?.busNumber ? `Bus ${bus.busNumber}` : "Bus not set", route?.name || "Route not set", shift?.name, shift?.startTime && `Departs ${shift.startTime}`].filter(Boolean).join(" · ")}
        actions={load && <Badge tone={load.tone}>{load.label}</Badge>}
      />

      {bus?.id ? <GateOccupancyCard busId={Number(bus.id)} capacity={capacity || undefined} /> : null}

      {(duty?.pastStopAlerts?.length ?? 0) > 0 && (
        <Alert tone="warning" title={`${duty!.pastStopAlerts.length} student(s) still on board past their stop`}>
          <ul className="space-y-0.5">
            {duty!.pastStopAlerts.map((a) => (
              <li key={a.studentId} className="truncate">
                {a.fullName}: drop at {a.expectedStopName}, now at {a.currentStopName}
              </li>
            ))}
          </ul>
        </Alert>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Stat label="Boarded" value={`${boardedCount} / ${tripBookings.length}`} hint={occupancy != null ? `${occupancy}% of seats` : undefined} />
        <Stat label="Awaiting" value={pendingCount} />
        <Stat label="Waitlist" value={waitlistCount} />
        <Stat label="Seats" value={capacity || "Not set"} hint={bus?.registrationNo} />
      </div>
      {load && (
        <div className="h-2 rounded-full bg-subtle overflow-hidden" role="img" aria-label={`${occupancy}% of seats taken`}>
          <div className={cn("h-full rounded-full transition-all", load.bar)} style={{ width: `${occupancy}%` }} />
        </div>
      )}

      {activeDepartureAlert ? (
        <Alert tone="danger" title="Departure alarm is ringing">
          <div className="flex flex-wrap gap-1.5 pt-1">
            <Badge tone="green">{onboardConfirmedCount} in the bus</Badge>
            <Badge tone="amber">{runningCount} running (2 min hold)</Badge>
            <Badge>{outside} not back</Badge>
          </div>
        </Alert>
      ) : null}

      {duty?.trip?.id && duty.trip.status !== "COMPLETED" && <RollCallCard tripId={duty.trip.id} />}

      {stopSummaries.length > 0 && (
        <div data-tour="conductor-manifest-stops">
        <Segmented
          label="Filter by stop"
          value={selectedStopId}
          onChange={setSelectedStopId}
          options={[
            { value: "ALL", label: `All stops (${tripBookings.length})` },
            ...stopSummaries.map((s) => ({
              value: s.id,
              label: (
                <span className="flex items-center gap-1.5">
                  <span className="truncate max-w-[10rem]">{s.name}</span>
                  <span className="opacity-80 tabular-nums">{s.boarded}/{s.total}</span>
                </span>
              ),
            })),
          ]}
        />
        </div>
      )}

      <Card className="space-y-3">
        <div data-tour="conductor-manifest-status">
        <Segmented<StatusFilter>
          label="Filter by status"
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { value: "ALL", label: `All (${tripBookings.length})` },
            { value: "AWAITING", label: `Awaiting (${pendingCount})` },
            { value: "BOARDED", label: `Boarded (${boardedCount})` },
            { value: "WAITLIST", label: `Waitlist (${waitlistCount})` },
            { value: "ROAMING", label: `Roaming (${roamingCount})` },
          ]}
        />
        </div>
        <Field label="Search passengers">
          <div className="relative">
            <Input
              type="search"
              inputMode="search"
              autoComplete="off"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Name, ID, seat or stop"
              className="pr-12"
            />
            {searchQuery && (
              <IconButton label="Clear search" size="sm" icon={<X className="w-4 h-4" />} onClick={() => setSearchQuery("")} className="absolute right-1 top-1/2 -translate-y-1/2" />
            )}
          </div>
        </Field>

        {filteredPassengers.length === 0 ? (
          <EmptyState
            icon={<Users className="w-6 h-6" />}
            title="No passengers"
            action={filtersOn && (
              <Button variant="secondary" onClick={() => { setSelectedStopId("ALL"); setStatusFilter("ALL"); setSearchQuery(""); }}>
                Clear filters
              </Button>
            )}
          >
            {filtersOn ? "Nobody matches these filters." : "Nobody is on this run yet."}
          </EmptyState>
        ) : (
          <ul className="space-y-2">
            {filteredPassengers.map((b) => {
              const e = b as EnrichedPassenger;
              const s = e.student || studentMap.get(b.studentId);
              const isBoarded = b.status === "BOARDED";
              const isAbsent = b.status === "ABSENT" || b.status === "NO_SHOW";
              const isWaitlisted = b.status === "WAITLISTED";
              const seat = b.seatNumber || e.seatCode || (isWaitlisted ? (b.waitlistPosition ? `WL-${b.waitlistPosition}` : "WL") : "No seat");
              const name = s?.fullName || e.fullName || "Name not set";
              const idCode = s?.studentIdCode || e.studentIdCode || "";
              const photo = s?.photoUrl || e.photoUrl || "";
              const phone = s?.phone || e.phone;
              const isTeacher = teacherIds.has(b.id) || teacherIds.has(b.studentId);
              return (
                <li
                  key={b.id || `passenger-${b.studentId}`}
                  className={cn(
                    "p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center gap-3 min-w-0",
                    isBoarded ? "border-success/30 bg-success-soft" : isAbsent ? "border-border opacity-70" : "border-border"
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className={cn(
                        "w-12 h-12 shrink-0 rounded-xl flex items-center justify-center px-1 text-center text-xs font-bold leading-tight tabular-nums",
                        isBoarded ? "bg-success text-white dark:text-black" : isWaitlisted ? "bg-warning-soft text-warning" : "bg-brand-50 dark:bg-brand-950 text-primary"
                      )}
                      aria-label={`Seat ${seat}`}
                    >
                      <span className="line-clamp-2 break-all">{seat}</span>
                    </div>
                    {photo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={getSafePhotoUrl(photo)}
                        alt=""
                        crossOrigin="anonymous"
                        referrerPolicy="no-referrer"
                        onError={(ev) => {
                          if (ev.currentTarget.src !== photo) ev.currentTarget.src = photo;
                        }}
                        className="w-12 h-12 rounded-xl object-cover shrink-0"
                      />
                    ) : (
                      <div title="No photo on file. Check their ID card." className="w-12 h-12 shrink-0 rounded-xl border border-dashed border-warning bg-warning-soft text-warning flex flex-col items-center justify-center">
                        <AlertTriangle aria-hidden className="w-4 h-4" />
                        <span className="text-xs font-medium leading-none mt-0.5">Check ID</span>
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-sm font-semibold truncate">{name}</p>
                        {isTeacher && <Badge tone="blue" className="shrink-0">Teacher</Badge>}
                        {b.status === "ALIGHTED" && <Badge tone="green" className="shrink-0">Alighted</Badge>}
                        {b.roamingStatus === "ONBOARD_CONFIRMED" ? (
                          <Badge tone="green" className="shrink-0">In bus</Badge>
                        ) : b.roamingStatus === "RUNNING_TO_BUS" ? (
                          <Badge tone="amber" className="shrink-0">Running</Badge>
                        ) : b.roamingStatus === "ROAMING" ? (
                          <Badge className="shrink-0">Roaming</Badge>
                        ) : null}
                      </div>
                      <p className="text-xs text-muted-foreground truncate">
                        {[idCode, stopName(b) || "Stop not set", s?.department, s?.semester && `Sem ${s.semester}`].filter(Boolean).join(" · ")}
                      </p>
                      {b.boardedAt && (
                        <p className="text-xs font-medium text-success truncate">
                          Boarded {time(b.boardedAt)}
                          {e.unlockedBy && ` · ${boardedVia(e.unlockedBy)}`}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 justify-end">
                    {phone && (
                      <a href={`tel:${phone}`} aria-label={`Call ${name}`} title={`Call ${name}`} className={linkButton({ variant: "secondary", className: "w-11 px-0" })}>
                        <Phone aria-hidden className="w-4 h-4 text-success" />
                      </a>
                    )}
                    {isBoarded ? (
                      <>
                        <Badge tone="green" className="h-11 px-3 text-sm">
                          <CheckCircle2 aria-hidden className="w-4 h-4" /> Boarded
                        </Badge>
                        <IconButton label={`Undo, mark ${name} not boarded`} variant="secondary" icon={<RotateCcw className="w-4 h-4" />} onClick={() => onMarkAttendance(b.studentId, "ABSENT")} />
                      </>
                    ) : (
                      <>
                        <Button variant="success" className="flex-1 sm:flex-initial px-5" data-tour="conductor-manifest-board" onClick={() => onMarkAttendance(b.studentId, "BOARDED")}>
                          <CheckCircle2 aria-hidden className="w-4 h-4" /> Board
                        </Button>
                        <Button variant="secondary" data-tour="conductor-manifest-absent" onClick={() => onMarkAttendance(b.studentId, "ABSENT")}>
                          Absent
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <div className={THUMB_BAR_SPACER} />
      <div className={THUMB_BAR}>
        <div className={THUMB_BAR_INNER}>
          <Link href="/conductor/scanner" className={linkButton({ variant: "secondary", size: "lg", className: "flex-1" })}>
            <QrCode aria-hidden className="w-5 h-5" /> Scan pass
          </Link>
          {activeDepartureAlert ? (
            <Button variant="secondary" size="lg" className="flex-1" data-tour="conductor-manifest-alarm" onClick={async () => onDismissDepartureAlert && (await onDismissDepartureAlert())}>
              <VolumeX aria-hidden className="w-5 h-5" /> Stop alarm
            </Button>
          ) : (
            <Button variant="danger" size="lg" className="flex-1" data-tour="conductor-manifest-alarm" onClick={openRecall}>
              <BellRing aria-hidden className="w-5 h-5" /> Alarm ({outside})
            </Button>
          )}
        </div>
      </div>

      <Sheet
        open={recallOpen}
        onClose={() => setRecallOpen(false)}
        title="Sound departure alarm"
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" size="lg" block onClick={() => setRecallOpen(false)}>Cancel</Button>
            <Button variant="danger" size="lg" block loading={sendingRecall} onClick={sendRecall}>Ring {outside} phones</Button>
          </div>
        }
      >
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>
            This starts the roll call (or sends its reminder if one is open). Students answer &ldquo;I&apos;m in the bus&rdquo;, &ldquo;Coming, 2 min&rdquo; or &ldquo;Not coming today&rdquo;. {outside} riders are not on the bus yet.
          </p>
          <Field label="Message">
            <Textarea value={recallMessage} onChange={(ev) => setRecallMessage(ev.target.value)} rows={3} />
          </Field>
        </div>
      </Sheet>
    </div>
  );
}

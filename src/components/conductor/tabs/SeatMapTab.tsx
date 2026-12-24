"use client";

import React, { useMemo } from "react";
import { busSeatList } from "@/lib/seat-map";
import { LayoutGrid, GraduationCap, CheckCircle2, User, Users, DoorOpen, CircleUser } from "lucide-react";
import { Button, Card, EmptyState, PageHeader, cn } from "@/components/ui";
import { Booking, Student, Bus, Route, Shift } from "@/lib/types";
import { generateSeatLayout, parseSeatLayout, getTeacherStartingSeats } from "@/lib/utils";
import type { EnrichedPassenger } from "../ConductorContext";
import { useAutoTour } from "@/components/tour/TourProvider";
import { CONDUCTOR_SEAT_MAP_TOUR_ID, conductorSeatMapTourSteps } from "@/lib/tours/conductor";
import { guideHref } from "@/lib/guides/guide-href";

interface SeatMapTabProps {
  bus?: Bus;
  route?: Route;
  shift?: Shift;
  tripBookings: (EnrichedPassenger | Booking)[];
  students: Student[];
  boardedCount: number;
  pendingCount: number;
  onSelectSeat: (seatData: any) => void;
  /** On today's chart but without a seat (auto-assigned by the boarding chart). */
  waiting?: EnrichedPassenger[];
  pickedStudentId?: string | null;
  onPickPassenger?: (p: EnrichedPassenger | null) => void;
  /** Other screens (transport admin, read-only): no conductor tour and their own heading. */
  embedded?: boolean;
  description?: string;
}

export function SeatMapTab({
  bus,
  route,
  shift,
  tripBookings,
  students,
  boardedCount,
  pendingCount,
  onSelectSeat,
  waiting = [],
  pickedStudentId = null,
  onPickPassenger,
  embedded = false,
  description,
}: SeatMapTabProps) {
  useAutoTour(CONDUCTOR_SEAT_MAP_TOUR_ID, conductorSeatMapTourSteps, !embedded);
  const capacity = Number(bus?.capacity || 0); // unknown capacity: the seat map stays empty
  const layout = bus?.seatLayout || "TWO_BY_TWO";
  const customRows = (bus as any)?.totalRows;
  const { left: leftCount, right: rightCount } = parseSeatLayout(layout);
  const leftCols = Array.from({ length: leftCount }, (_, i) => String.fromCharCode(65 + i));
  const rightCols = Array.from({ length: rightCount }, (_, i) => String.fromCharCode(65 + leftCount + i));
  const totalGridCols = leftCount > 0 && rightCount > 0 ? leftCount + 1 + rightCount : 4;

  const effectiveTeacherCount =
    typeof (bus as any)?.teacher_seats_count === "number"
      ? (bus as any).teacher_seats_count
      : typeof (bus as any)?.teacherSeatsCount === "number"
      ? (bus as any).teacherSeatsCount
      : 0;

  const seatMap = (bus as any)?.seatMap ?? null;
  const allGeneratedSeats = useMemo(() => {
    // The bus's real seat map (missing seats left out) when saved; else the old generated grid.
    if (seatMap) return busSeatList({ seatMap });
    if (!capacity || capacity <= 0 || !layout || layout === "NONE" || leftCount <= 0 || rightCount <= 0) {
      return capacity > 0 ? generateSeatLayout(capacity, "TWO_BY_TWO", customRows) : [];
    }
    return generateSeatLayout(capacity, layout, customRows);
  }, [seatMap, capacity, layout, customRows, leftCount, rightCount]);

  const teacherReservedSet = useMemo(() => {
    return new Set(getTeacherStartingSeats(allGeneratedSeats, effectiveTeacherCount));
  }, [allGeneratedSeats, effectiveTeacherCount]);

  // Fast student index map
  const studentMap = useMemo(() => {
    const map = new Map<string, Student>();
    students.forEach(s => {
      if (s.id) map.set(s.id, s);
      if (s.userId) map.set(s.userId, s);
    });
    return map;
  }, [students]);

  const rows = useMemo(() => {
    if (allGeneratedSeats.length === 0) return [];
    const seatSet = new Set(allGeneratedSeats);

    let maxRow = 0;
    allGeneratedSeats.forEach((s: string) => {
      const match = s.match(/^(\d+)/);
      if (match) {
        const r = parseInt(match[1], 10);
        if (r > maxRow) maxRow = r;
      }
    });

    const getSeatInfo = (seatCode: string) => {
      const booking = tripBookings.find(
        b => b.seatNumber === seatCode || (b as any).seatCode === seatCode
      );
      const student = booking ? (booking as EnrichedPassenger).student || studentMap.get(booking.studentId) : undefined;
      const isBoarded = booking?.status === "BOARDED" || (booking as any)?.isBoarded;
      return {
        seatCode,
        booking,
        student,
        isBoarded,
        isConfirmed: booking?.status === "CONFIRMED" || (booking?.status as any) === "ASSIGNED",
        isWaitlisted: booking?.status === "WAITLISTED",
      };
    };

    return Array.from({ length: maxRow }, (_, rowIndex) => {
      const rowNum = rowIndex + 1;
      const isLastRow = rowNum === maxRow && maxRow > 1;

      const left = leftCols.map(col => {
        const code = `${rowNum}${col}`;
        return seatSet.has(code) ? getSeatInfo(code) : null;
      });

      const middle = isLastRow && seatSet.has(`${rowNum}M`) ? getSeatInfo(`${rowNum}M`) : null;

      const right = rightCols.map(col => {
        const code = `${rowNum}${col}`;
        return seatSet.has(code) ? getSeatInfo(code) : null;
      });

      return {
        rowNum,
        isLastRow,
        left,
        middle,
        right,
      };
    });
  }, [allGeneratedSeats, leftCols, rightCols, tripBookings, studentMap]);

  const renderSeatButton = (seatData: {
    seatCode: string;
    booking?: Booking;
    student?: Student;
    isBoarded?: boolean;
    isConfirmed?: boolean;
    isWaitlisted?: boolean;
  }) => {
    const isTeacherReserved = teacherReservedSet.has(seatData.seatCode);
    const isPickTarget = Boolean(pickedStudentId) && !seatData.booking;
    const passengerName = seatData.student?.fullName || (seatData.booking as any)?.fullName;
    const initials = passengerName
      ? passengerName
          .split(" ")
          .map((n: string) => n[0])
          .slice(0, 2)
          .join("")
          .toUpperCase()
      : "";
    const label = seatData.isBoarded
      ? `Seat ${seatData.seatCode}: boarded by ${passengerName || "passenger"}`
      : seatData.isConfirmed
      ? `Seat ${seatData.seatCode}: reserved for ${passengerName || "passenger"}`
      : isTeacherReserved
      ? `Seat ${seatData.seatCode}: teacher seat`
      : `Seat ${seatData.seatCode}: free`;

    return (
      <button
        key={seatData.seatCode}
        type="button"
        onClick={() => onSelectSeat(seatData)}
        aria-label={label}
        title={label}
        className={cn(
          "min-h-12 min-w-0 p-1 rounded-xl text-xs font-semibold tabular-nums flex flex-col items-center justify-center border transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          isPickTarget && "ring-2 ring-warning",
          seatData.isBoarded
            ? "bg-success border-success text-white dark:text-black"
            : seatData.isConfirmed
            ? "bg-primary border-primary text-primary-foreground"
            : isTeacherReserved
            ? "bg-info-soft border-info/30 text-info"
            : "bg-card border-border text-muted-foreground hover:bg-subtle hover:text-foreground"
        )}
      >
        <span className="flex items-center gap-0.5 leading-none">
          {seatData.isBoarded ? (
            <CheckCircle2 aria-hidden className="w-3.5 h-3.5 shrink-0" />
          ) : seatData.isConfirmed ? (
            <User aria-hidden className="w-3.5 h-3.5 shrink-0" />
          ) : isTeacherReserved ? (
            <GraduationCap aria-hidden className="w-3.5 h-3.5 shrink-0" />
          ) : null}
          <span>{seatData.seatCode}</span>
        </span>
        {initials && (
          <span aria-hidden className="text-xs font-medium truncate max-w-full opacity-90 mt-0.5">
            {initials}
          </span>
        )}
      </button>
    );
  };

  const legend = [
    { cls: "bg-success border-success text-white dark:text-black", Icon: CheckCircle2, label: `Boarded (${boardedCount})` },
    { cls: "bg-primary border-primary text-primary-foreground", Icon: User, label: `Awaiting (${pendingCount})` },
    { cls: "bg-info-soft border-info/30 text-info", Icon: GraduationCap, label: `Teacher (${effectiveTeacherCount})` },
    { cls: "bg-card border-border text-muted-foreground", Icon: null, label: "Free" },
  ];

  return (
    <div className="space-y-4">
      {embedded ? (
        description ? <p className="text-sm text-muted-foreground">{description}</p> : null
      ) : (
        <PageHeader title="Seat map" description={`Bus ${bus?.busNumber || "not set"} · Tap a seat to see who sits there`} info={{ text: "You can also board a student from their seat.", href: guideHref("conductor") }} />
      )}
      <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-foreground" aria-label="Seat colours" data-tour="conductor-seatmap-legend">
        {legend.map(({ cls, Icon, label }) => (
          <li key={label} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("w-5 h-5 rounded-md border flex items-center justify-center", cls)}>
              {Icon && <Icon className="w-3 h-3" />}
            </span>
            {label}
          </li>
        ))}
      </ul>

      {/* ── STUDENTS ON THE CHART WITHOUT A SEAT ── */}
      {waiting.length > 0 && (
        <Card className="space-y-3 border-warning/30 bg-warning-soft" data-tour="conductor-seatmap-unseated">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-foreground flex items-center gap-1.5 min-w-0">
              <Users aria-hidden className="w-4 h-4 shrink-0 text-warning" />
              <span className="truncate">No seat yet ({waiting.length})</span>
            </h2>
            {pickedStudentId && (
              <Button variant="secondary" onClick={() => onPickPassenger?.(null)}>
                Cancel
              </Button>
            )}
          </div>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {pickedStudentId ? "Now tap a free seat to board this student there." : "Tap a student, then tap a free seat to board them."}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {waiting.map((p) => {
              const picked = p.studentId === pickedStudentId;
              return (
                <button
                  key={p.studentId}
                  type="button"
                  aria-pressed={picked}
                  onClick={() => onPickPassenger?.(picked ? null : p)}
                  className={cn(
                    "flex items-center gap-3 p-2 min-h-14 rounded-xl border text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    picked ? "bg-primary border-primary text-primary-foreground" : "bg-card border-border text-foreground hover:bg-subtle"
                  )}
                >
                  {p.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.photoUrl} alt="" className="w-10 h-10 rounded-xl object-cover shrink-0" />
                  ) : (
                    <span aria-hidden className="w-10 h-10 rounded-xl bg-subtle text-muted-foreground flex items-center justify-center text-xs font-semibold shrink-0">
                      {p.fullName.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold truncate">{p.fullName}</span>
                    <span className={cn("block text-xs truncate", picked ? "opacity-90" : "text-muted-foreground")}>
                      {[p.studentIdCode, p.boardingStopName].filter(Boolean).join(" · ") || "Stop not set"}
                    </span>
                  </span>
                  {picked && <CheckCircle2 aria-hidden className="w-5 h-5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </Card>
      )}

      {/* ── BUS FLOOR PLAN ── */}
      <Card className="max-w-md mx-auto p-3 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground" data-tour="conductor-seatmap-front">
          <span className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-subtle">
            <DoorOpen aria-hidden className="w-4 h-4" /> Front door
          </span>
          <span className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-subtle">
            <CircleUser aria-hidden className="w-4 h-4" /> Driver
          </span>
        </div>

        <div className="space-y-2" data-tour="conductor-seatmap-seats">
          {rows.length === 0 ? (
            <EmptyState icon={<LayoutGrid className="w-6 h-6" />} title="No seat layout">
              This bus has no seats set up yet. Ask the transport office to add the layout.
            </EmptyState>
          ) : (
            rows.map(row => (
              <div
                key={row.rowNum}
                className="grid gap-1.5 sm:gap-2 items-center"
                style={{ gridTemplateColumns: `repeat(${totalGridCols}, minmax(0, 1fr))` }}
              >
                {row.left.map((item, idx) =>
                  item ? renderSeatButton(item) : <div key={`empty-left-${idx}`} className="w-full h-12" />
                )}

                {/* Aisle, or the rear bench middle seat */}
                {row.isLastRow && row.middle ? (
                  renderSeatButton(row.middle)
                ) : (
                  <div aria-hidden className="h-12 mx-auto w-px bg-border" />
                )}

                {row.right.map((item, idx) =>
                  item ? renderSeatButton(item) : <div key={`empty-right-${idx}`} className="w-full h-12" />
                )}
              </div>
            ))
          )}
        </div>

        <p className="text-center text-xs text-muted-foreground pt-2 border-t border-border">Back of the bus</p>
      </Card>
    </div>
  );
}

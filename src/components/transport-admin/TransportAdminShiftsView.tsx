"use client";

import React, { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { store } from "@/lib/client-store";
import { formatDate, formatTime } from "@/lib/utils";
import { Building2, Clock, Edit2, Home, Layers, Navigation, Plus, RotateCcw, Search, Shuffle, Trash2, GraduationCap } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Field, IconButton, Input, PageHeader, Segmented, Stat, useConfirm, useToast } from "@/components/ui";
import { TransportAdminShiftForm } from "./TransportAdminShiftForm";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TA_SHIFTS_TOUR_ID, taShiftsTourSteps } from "@/lib/tours/transport-admin";
import type { Shift, Trip, Route, Bus, Staff, TripDirection, ShiftType } from "@/lib/types";

export interface TransportAdminShiftsProps {
  initialShifts?: Shift[];
  initialTrips?: Trip[];
  initialRoutes?: Route[];
  initialBuses?: Bus[];
  initialStaff?: Staff[];
}

export default function TransportAdminShiftsView({
  initialShifts = [],
  initialTrips = [],
  initialRoutes = [],
  initialBuses = [],
  initialStaff = [],
}: TransportAdminShiftsProps = {}) {
  const router = useRouter();
  const [shifts, setShifts] = useState<Shift[]>(() => (initialShifts.length > 0 ? initialShifts : store.getShifts()));
  const [trips, setTrips] = useState<Trip[]>(() => (initialTrips.length > 0 ? initialTrips : store.getTrips()));
  const [routes, setRoutes] = useState<Route[]>(() => (initialRoutes.length > 0 ? initialRoutes : store.getRoutes()));
  const [buses, setBuses] = useState<Bus[]>(() => (initialBuses.length > 0 ? initialBuses : store.getBuses()));

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDirectionFilter, setSelectedDirectionFilter] = useState<"ALL" | TripDirection>("ALL");
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<"ALL" | string>("ALL");
  const [showRetired, setShowRetired] = useState(false);

  const [isEditingFormOpen, setIsEditingFormOpen] = useState(false);
  const [editingShift, setEditingShift] = useState<Partial<Shift> | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const toast = useToast();
  const confirmDialog = useConfirm();
  useAutoTour(TA_SHIFTS_TOUR_ID, taShiftsTourSteps);

  useEffect(() => {
    const unsub = store.subscribe(() => {
      setShifts(store.getShifts());
      setTrips(store.getTrips());
      setRoutes(store.getRoutes());
      setBuses(store.getBuses());
    });
    return unsub;
  }, []);

  const showToast = (msg: string) => toast(msg);

  // Compute Active Trips per Shift
  const shiftTripsCountMap = useMemo(() => {
    const map = new Map<string, number>();
    trips.forEach((t) => {
      if (t.shiftId) {
        map.set(t.shiftId, (map.get(t.shiftId) || 0) + 1);
      }
    });
    return map;
  }, [trips]);

  const activeShifts = useMemo(() => shifts.filter((s) => s.isActive !== false), [shifts]);
  const retiredCount = shifts.length - activeShifts.length;

  // Shift Statistics (active shifts only)
  const stats = useMemo(() => {
    const total = activeShifts.length;
    const morning = activeShifts.filter((s) => s.direction === "HOME_TO_CAMPUS" || s.shiftType === "MORNING").length;
    const evening = activeShifts.filter((s) => s.direction === "CAMPUS_TO_HOME" || s.shiftType === "EVENING").length;
    const special = activeShifts.filter((s) => s.isSpecial || s.direction === "CAMPUS_TO_CAMPUS").length;
    return { total, morning, evening, special };
  }, [activeShifts]);

  // Filtered Shifts
  const filteredShifts = useMemo(() => {
    return shifts.filter((sh) => {
      if (!showRetired && sh.isActive === false) return false;
      if (selectedDirectionFilter !== "ALL" && sh.direction !== selectedDirectionFilter) return false;
      if (selectedTypeFilter !== "ALL" && sh.shiftType !== selectedTypeFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matches =
          sh.name.toLowerCase().includes(q) ||
          sh.shiftType.toLowerCase().includes(q) ||
          sh.startTime.includes(q) ||
          sh.endTime.includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [shifts, showRetired, selectedDirectionFilter, selectedTypeFilter, searchQuery]);

  const handleOpenNewForm = () => {
    setEditingShift({
      name: "",
      shiftType: "MORNING",
      direction: "HOME_TO_CAMPUS",
      startTime: "07:30",
      endTime: "08:45",
      bookingCutoffMins: 30,
      isSpecial: false,
    });
    setIsEditingFormOpen(true);
  };

  const handleOpenEditForm = (shift: Shift) => {
    setEditingShift({ ...shift });
    setIsEditingFormOpen(true);
  };

  const handleSaveShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingShift?.name?.trim()) {
      toast("Shift name is required", { tone: "error" });
      return;
    }
    setIsSaving(true);
    try {
      if (editingShift.id) {
        const d = await store.updateShift(editingShift.id, editingShift);
        // A run already left or its chart is out today: the new time waits for tomorrow (PUT /api/shifts).
        showToast(
          d?.scheduledFrom
            ? `Today's runs of "${editingShift.name}" have already started, so the new time applies from tomorrow (${formatDate(d.scheduledFrom)}).`
            : `Shift "${editingShift.name}" updated`
        );
      } else {
        await store.createShift({
          name: editingShift.name.trim(),
          shiftType: editingShift.shiftType || "MORNING",
          direction: editingShift.direction || "HOME_TO_CAMPUS",
          startTime: editingShift.startTime || "07:30",
          endTime: editingShift.endTime || "08:45",
          bookingCutoffMins: Number(editingShift.bookingCutoffMins) || 30,
          isSpecial: Boolean(editingShift.isSpecial),
        });
        showToast(`Shift "${editingShift.name}" created`);
      }
      // The store subscription will update shifts when load(true) finishes
      setIsEditingFormOpen(false);
      setEditingShift(null);
    } catch (err: any) {
      toast("Could not save the shift: " + (err.message || "Unknown error"), { tone: "error" });
    } finally {
      setIsSaving(false);
    }
  };

  const cancelPending = async (shift: Shift) => {
    const ok = await confirmDialog({
      title: `Drop the new time for "${shift.name}"?`,
      message: "The shift keeps its current time tomorrow and after.",
      confirmLabel: "Drop the change",
      destructive: true,
    });
    if (!ok) return;
    try {
      await store.updateShift(shift.id, { cancelPending: true });
      // The store subscription will update shifts when load(true) finishes
      toast("The change waiting for tomorrow was dropped.");
    } catch (err: any) {
      toast("Could not drop the change: " + (err.message || "Unknown error"), { tone: "error" });
    }
  };

  const handleDeleteShift = async (shift: Shift) => {
    const assignedCount = shiftTripsCountMap.get(shift.id) || 0;
    const willRetire = assignedCount > 0;

    const ok = await confirmDialog({
      title: willRetire ? `Switch off shift "${shift.name}"?` : `Delete shift "${shift.name}"?`,
      message: willRetire
        ? `It has ${assignedCount} trip(s), so it will be switched off instead of deleted to keep trip history.`
        : "This cannot be undone.",
      confirmLabel: willRetire ? "Switch off" : "Delete shift",
      destructive: true,
    });
    if (!ok) return;

    try {
      const res = await store.deleteShift(shift.id);
      // The store subscription will update shifts when load(true) finishes
      showToast(
        res?.message ||
          (res?.retired
            ? `Shift "${shift.name}" has past trips, so it was switched off instead of deleted.`
            : `Shift "${shift.name}" deleted`)
      );
    } catch (err: any) {
      toast("Could not delete the shift: " + (err.message || "Unknown error"), { tone: "error" });
    }
  };

  const handleReactivateShift = async (shift: Shift) => {
    try {
      await store.updateShift(shift.id, { isActive: true });
      showToast(`Shift "${shift.name}" turned back on`);
    } catch (err: any) {
      toast("Could not turn the shift back on: " + (err.message || "Unknown error"), { tone: "error" });
    }
  };

  const dirLabel = (dir: TripDirection) =>
    dir === "HOME_TO_CAMPUS" ? "Home → Campus" : dir === "CAMPUS_TO_HOME" ? "Campus → Home" : "Campus ⇄ Campus";
  const DirIcon = ({ dir }: { dir: TripDirection }) =>
    dir === "HOME_TO_CAMPUS" ? <Home aria-hidden className="w-3.5 h-3.5" /> : dir === "CAMPUS_TO_HOME" ? <Building2 aria-hidden className="w-3.5 h-3.5" /> : <Shuffle aria-hidden className="w-3.5 h-3.5" />;

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-16">
      <PageHeader
        title="Shifts"
        description="Departure windows and booking cutoffs for each shift."
        actions={
          <>
            <Link
              href="/transport-admin/trips"
              className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Navigation aria-hidden className="w-4 h-4" />
              Trips
            </Link>
            <Button onClick={handleOpenNewForm} data-tour="transport-admin-create-shift">
              <Plus aria-hidden className="w-4 h-4" />
              Create shift
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Total shifts" value={stats.total} />
        <Stat label="Home → Campus" value={stats.morning} />
        <Stat label="Campus → Home" value={stats.evening} />
        <Stat label="Inter-campus and special" value={stats.special} />
      </div>

      <Card className="flex flex-col md:flex-row md:items-end justify-between gap-3" data-tour="transport-admin-shift-filters">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Segmented
            label="Filter shifts by direction"
            value={selectedDirectionFilter}
            onChange={setSelectedDirectionFilter}
            options={[
              { value: "ALL", label: `All (${activeShifts.length})` },
              { value: "HOME_TO_CAMPUS", label: "Home → Campus" },
              { value: "CAMPUS_TO_HOME", label: "Campus → Home" },
              { value: "CAMPUS_TO_CAMPUS", label: "Campus ⇄ Campus" },
            ]}
            className="min-w-0"
          />
          {retiredCount > 0 && (
            <Button
              type="button"
              size="sm"
              variant={showRetired ? "primary" : "secondary"}
              aria-pressed={showRetired}
              onClick={() => setShowRetired((v) => !v)}
            >
              {showRetired ? "Hide" : "Show"} switched off ({retiredCount})
            </Button>
          )}
        </div>
        <Field label="Search shifts" className="w-full md:max-w-xs">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Name or time"
              autoComplete="off"
              className="pl-9"
            />
          </div>
        </Field>
      </Card>

      {filteredShifts.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Clock className="w-6 h-6" />}
            title={shifts.length === 0 ? "No shifts yet" : "No shifts match"}
            action={
              <Button onClick={handleOpenNewForm}>
                <Plus aria-hidden className="w-4 h-4" />
                Create shift
              </Button>
            }
          >
            {shifts.length === 0 ? "Create a shift to schedule departures." : "Change the search or direction filter, or create a new shift."}
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredShifts.map((sh) => {
            const assignedTrips = shiftTripsCountMap.get(sh.id) || 0;
            const retired = sh.isActive === false;
            const dir = sh.direction || "HOME_TO_CAMPUS";
            const dirTone: "green" | "blue" | "neutral" = dir === "HOME_TO_CAMPUS" ? "green" : dir === "CAMPUS_TO_HOME" ? "blue" : "neutral";

            return (
              <li key={sh.id} className="min-w-0">
                <Card className={`h-full flex flex-col justify-between gap-4 ${retired ? "opacity-80" : ""}`} data-tour="transport-admin-shift-card">
                  <div className="space-y-3 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge tone={dirTone}>
                        <DirIcon dir={dir} />
                        {dirLabel(dir)}
                      </Badge>
                      <Badge>{sh.shiftType.charAt(0) + sh.shiftType.slice(1).toLowerCase()}</Badge>
                    </div>

                    <div className="min-w-0">
                      <h2 className="text-base font-semibold text-foreground break-words">{sh.name}</h2>
                      <div className="flex flex-wrap gap-1.5 mt-1.5 empty:hidden">
                        {retired && <Badge tone="amber">Switched off</Badge>}
                        {sh.isSpecial && (
                          <Badge tone="amber">
                            <GraduationCap aria-hidden className="w-3.5 h-3.5" />
                            Special / restricted
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-subtle">
                      <p className="text-xs text-muted-foreground">Departure window</p>
                      <p className="flex items-center gap-2 text-base font-semibold tabular-nums text-foreground">
                        <Clock aria-hidden className="w-4 h-4 text-primary" />
                        {formatTime(sh.startTime)} <span aria-hidden className="text-muted-foreground font-normal">→</span>
                        <span className="sr-only">to</span> {formatTime(sh.endTime)}
                      </p>
                    </div>

                    {sh.pendingChange && (
                      <Alert
                        tone="info"
                        title={`New time from ${formatDate(sh.pendingChange.from)}`}
                        action={<Button size="sm" variant="secondary" onClick={() => cancelPending(sh)}>Drop</Button>}
                      >
                        {[
                          sh.pendingChange.startTime || sh.pendingChange.endTime
                            ? `${formatTime(sh.pendingChange.startTime || sh.startTime)} → ${formatTime(sh.pendingChange.endTime || sh.endTime)}`
                            : null,
                          sh.pendingChange.bookingCutoffMins != null ? `cutoff ${sh.pendingChange.bookingCutoffMins} min before` : null,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </Alert>
                    )}

                    <dl className="grid grid-cols-2 gap-2">
                      <div className="p-2.5 rounded-xl border border-border">
                        <dt className="text-xs text-muted-foreground">Booking cutoff</dt>
                        <dd className="text-sm font-medium text-foreground tabular-nums">{sh.bookingCutoffMins} min before</dd>
                      </div>
                      <div className="p-2.5 rounded-xl border border-border">
                        <dt className="text-xs text-muted-foreground">Trips</dt>
                        <dd className="text-sm font-medium text-foreground tabular-nums">{assignedTrips}</dd>
                      </div>
                    </dl>
                  </div>

                  <div className="pt-3 border-t border-border flex items-center gap-2">
                    {retired ? (
                      <Button variant="secondary" className="flex-1 h-11" onClick={() => handleReactivateShift(sh)}>
                        <RotateCcw aria-hidden className="w-4 h-4" />
                        Turn back on
                      </Button>
                    ) : (
                      <Link
                        href={`/transport-admin/trips?shiftId=${encodeURIComponent(sh.id)}`}
                        data-tour="transport-admin-shift-schedule"
                        className="flex-1 inline-flex items-center justify-center gap-2 h-11 px-3 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Navigation aria-hidden className="w-4 h-4" />
                        Schedule trip
                      </Link>
                    )}
                    <IconButton label={`Edit shift ${sh.name}`} icon={<Edit2 className="w-4 h-4" />} variant="secondary" onClick={() => handleOpenEditForm(sh)} />
                    {!retired && (
                      <IconButton
                        label={`Switch off or delete shift ${sh.name}`}
                        icon={<Trash2 className="w-4 h-4" />}
                        variant="secondary"
                        className="text-danger hover:bg-danger-soft"
                        onClick={() => handleDeleteShift(sh)}
                      />
                    )}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      <TransportAdminShiftForm
        open={isEditingFormOpen}
        editingShift={editingShift}
        setEditingShift={setEditingShift}
        isSaving={isSaving}
        onSubmit={handleSaveShift}
        onCancel={() => {
          setIsEditingFormOpen(false);
          setEditingShift(null);
        }}
      />

    </div>
  );
}

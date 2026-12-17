"use client";

import React from "react";
import { Check, GraduationCap, Lock, Search, UserPlus } from "lucide-react";
import { store } from "@/lib/client-store";
import type { Bus, Route, Shift, SpecialShiftAllocation, Staff, Student, Trip } from "@/lib/types";
import { Alert, Badge, Button, EmptyState, Field, Input, Select, Sheet, Stat, cn } from "@/components/ui";

export interface NewTripDraft {
  tripDate: string;
  routeId: string;
  busId: number;
  shiftId: string;
  driverId: string;
  conductorId: string;
  isSpecial: boolean;
  facilityType: "REGULAR" | "PLACEMENT_DRIVE" | "EVENT";
}

/** Schedule-trip sheet. Pure presentation: state and submit live in TransportAdminTripsView. */
export function TransportAdminTripForm({
  open,
  newTrip,
  setNewTrip,
  routes,
  shifts,
  buses,
  staff,
  isSubmitting,
  onSubmit,
  onClose,
}: {
  open: boolean;
  newTrip: NewTripDraft;
  setNewTrip: React.Dispatch<React.SetStateAction<NewTripDraft>>;
  routes: Route[];
  shifts: Shift[];
  buses: Bus[];
  staff: Staff[];
  isSubmitting: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}) {
  const formId = "transport-admin-trip-form";
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Schedule a trip"
      className="sm:max-w-xl"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={isSubmitting} disabled={!newTrip.routeId || !(newTrip.busId > 0) || !newTrip.shiftId}>
            {!isSubmitting && <Check aria-hidden className="w-4 h-4" />}
            {isSubmitting ? "Scheduling…" : "Schedule trip"}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="space-y-4">
        <p className="text-sm text-muted-foreground">Pick the date, route, shift and bus for this run.</p>

        <div className="p-3 rounded-xl bg-subtle border border-border space-y-3">
          <label className="flex items-start gap-3 cursor-pointer min-h-11">
            <input
              type="checkbox"
              checked={newTrip.isSpecial}
              onChange={(e) =>
                setNewTrip((prev) => ({
                  ...prev,
                  isSpecial: e.target.checked,
                  facilityType: e.target.checked ? (prev.facilityType === "REGULAR" ? "PLACEMENT_DRIVE" : prev.facilityType) : "REGULAR",
                }))
              }
              className="mt-0.5 w-5 h-5 rounded accent-primary shrink-0"
            />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                <GraduationCap aria-hidden className="w-4 h-4 text-warning" />
                Special trip
              </span>
              <span className="block text-xs text-muted-foreground">Only students the admin allocates can see and book it.</span>
            </span>
          </label>

          {newTrip.isSpecial && (
            <fieldset className="pt-3 border-t border-border">
              <legend className="sr-only">Special trip type</legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                {[
                  { value: "PLACEMENT_DRIVE" as const, label: "Placement drive" },
                  { value: "EVENT" as const, label: "Campus event" },
                ].map((o) => (
                  <label key={o.value} className="flex items-center gap-2 min-h-11 cursor-pointer text-sm text-foreground">
                    <input
                      type="radio"
                      name="facilityType"
                      value={o.value}
                      checked={newTrip.facilityType === o.value}
                      onChange={() => setNewTrip((prev) => ({ ...prev, facilityType: o.value }))}
                      className="w-5 h-5 accent-primary"
                    />
                    {o.label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </div>

        <Field label="Date" required>
          <Input type="date" required value={newTrip.tripDate} onChange={(e) => setNewTrip((prev) => ({ ...prev, tripDate: e.target.value }))} />
        </Field>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Route" required>
            <Select value={newTrip.routeId} onChange={(e) => setNewTrip((prev) => ({ ...prev, routeId: e.target.value }))}>
              <option value="">Choose a route</option>
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Shift" required>
            <Select value={newTrip.shiftId || ""} onChange={(e) => setNewTrip((prev) => ({ ...prev, shiftId: e.target.value }))}>
              <option value="">{shifts.length === 0 ? "No shifts yet" : "Choose a shift"}</option>
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.startTime} – {s.endTime})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Bus" required>
            <Select value={newTrip.busId > 0 ? String(newTrip.busId) : ""} onChange={(e) => setNewTrip((prev) => ({ ...prev, busId: e.target.value ? Number(e.target.value) : -1 }))}>
              <option value="">Choose a bus</option>
              {buses.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  Bus {b.busNumber} · {b.capacity} seats ({b.registrationNo}) {b.status !== "ACTIVE" ? `· ${b.status}` : ""}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Driver (optional)">
            <Select value={newTrip.driverId} onChange={(e) => setNewTrip((prev) => ({ ...prev, driverId: e.target.value }))}>
              <option value="">No driver</option>
              {staff
                .filter((s) => s.role === "driver")
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName} ({d.phone})
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Conductor (optional)">
            <Select value={newTrip.conductorId} onChange={(e) => setNewTrip((prev) => ({ ...prev, conductorId: e.target.value }))}>
              <option value="">No conductor</option>
              {staff
                .filter((s) => s.role === "conductor" || s.role === "driver")
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName} ({c.phone})
                  </option>
                ))}
            </Select>
          </Field>
        </div>
      </form>
    </Sheet>
  );
}

/** Allocate students to a special shift. Store calls are the same as the original inline modal. */
export function TransportAdminTripAllocationSheet({
  allocatingTrip,
  shifts,
  routes,
  buses,
  students,
  allocations,
  setAllocations,
  studentSearch,
  setStudentSearch,
  showToast,
  onClose,
}: {
  allocatingTrip: Trip | null;
  shifts: Shift[];
  routes: Route[];
  buses: Bus[];
  students: Student[];
  allocations: SpecialShiftAllocation[];
  setAllocations: (a: SpecialShiftAllocation[]) => void;
  studentSearch: string;
  setStudentSearch: (v: string) => void;
  showToast: (msg: string) => void;
  onClose: () => void;
}) {
  const tripShift = allocatingTrip ? shifts.find((s) => s.id === allocatingTrip.shiftId) : undefined;
  const tripRoute = allocatingTrip ? routes.find((r) => r.id === allocatingTrip.routeId) : undefined;
  const tripBus = allocatingTrip ? buses.find((b) => b.id === allocatingTrip.busId) : undefined;
  const shiftAllocations = allocatingTrip ? allocations.filter((a) => a.shiftId === allocatingTrip.shiftId) : [];
  const allocatedStudentIds = new Set(shiftAllocations.map((a) => a.studentId));
  const allocationOf = new Map(shiftAllocations.map((a) => [a.studentId, a]));

  const filteredStudents = students.filter((s) => {
    const query = studentSearch.toLowerCase();
    return (
      s.fullName?.toLowerCase().includes(query) ||
      s.email?.toLowerCase().includes(query) ||
      s.studentIdCode?.toLowerCase().includes(query) ||
      s.department?.toLowerCase().includes(query) ||
      s.className?.toLowerCase().includes(query) ||
      s.courseName?.toLowerCase().includes(query)
    );
  });

  return (
    <Sheet
      open={allocatingTrip != null}
      onClose={onClose}
      title="Allocate students"
      className="sm:max-w-2xl"
      footer={
        <div className="flex justify-end">
          <Button onClick={onClose}>Done</Button>
        </div>
      }
    >
      {allocatingTrip && (
        <div className="space-y-4">
          <div className="space-y-1">
            <p className="text-sm text-foreground">
              <strong>{tripShift?.name || "Shift not set"}</strong> · Route: {tripRoute?.name || "Not set"}
            </p>
            <Alert tone="warning">
              <span className="inline-flex items-center gap-1.5">
                <Lock aria-hidden className="w-3.5 h-3.5 shrink-0" />
                Only allocated students will see this shift in their portal.
              </span>
            </Alert>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Stat label="Allocated" value={shiftAllocations.length} hint="students" />
            <Stat label="Bus capacity" value={tripBus?.capacity ?? "—"} hint={tripBus ? `Bus ${tripBus.busNumber}` : "Bus not set"} />
            <div className="p-3 rounded-xl bg-card border border-border min-w-0 col-span-2 sm:col-span-1">
              <div className="text-xs font-medium text-muted-foreground">Trip code</div>
              <div className="mt-0.5 text-sm font-mono text-foreground truncate">{allocatingTrip.tripCode}</div>
            </div>
          </div>

          <Field label="Search students">
            <div className="relative">
              <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                type="search"
                placeholder="Name, email, student ID or course"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                autoComplete="off"
                className="pl-9"
              />
            </div>
          </Field>

          {filteredStudents.length === 0 ? (
            <EmptyState icon={<Search className="w-6 h-6" />} title="No matching students">
              Try another name, email or student ID.
            </EmptyState>
          ) : (
            <ul className="space-y-2">
              {filteredStudents.map((student) => {
                const isAllocated = allocatedStudentIds.has(student.id);
                const allocation = allocationOf.get(student.id);
                return (
                  <li
                    key={student.id}
                    className={cn(
                      "p-3 rounded-xl border flex items-center justify-between gap-3",
                      isAllocated ? "bg-warning-soft border-warning/30" : "bg-card border-border"
                    )}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div aria-hidden className="w-9 h-9 rounded-xl flex items-center justify-center font-semibold text-sm shrink-0 bg-subtle text-foreground">
                        {student.fullName.charAt(0)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-foreground flex flex-wrap items-center gap-2 min-w-0">
                          <span className="truncate">{student.fullName}</span>
                          {isAllocated &&
                            (allocation?.status === "PENDING" ? (
                              <Badge tone="blue">Waiting for Super Admin</Badge>
                            ) : allocation?.status === "REJECTED" ? (
                              <Badge tone="red">Rejected</Badge>
                            ) : (
                              <Badge tone="amber">Allocated</Badge>
                            ))}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">
                          ID: {student.studentIdCode || "Not set"}
                          {student.email ? ` · ${student.email}` : ""}
                          {student.department || student.courseName ? ` · ${student.department || student.courseName}` : ""}
                          {student.semester ? ` (Sem ${student.semester})` : ""}
                        </p>
                        {allocation?.status === "REJECTED" && allocation.decisionReason && (
                          <p className="text-xs text-danger break-words">Super Admin: {allocation.decisionReason}</p>
                        )}
                      </div>
                    </div>

                    {isAllocated ? (
                      <Button
                        variant="secondary"
                        className="shrink-0 text-danger"
                        onClick={async () => {
                          await store.removeStudentFromSpecialShift(allocatingTrip.shiftId, student.id);
                          setAllocations([...store.getSpecialShiftAllocations()]);
                          showToast(`Removed ${student.fullName}`);
                        }}
                      >
                        Remove
                      </Button>
                    ) : (
                      <Button
                        className="shrink-0"
                        onClick={async () => {
                          await store.allocateStudentToSpecialShift(allocatingTrip.shiftId, student.id, allocatingTrip.id);
                          const all = [...store.getSpecialShiftAllocations()];
                          setAllocations(all);
                          const added = all.find((a) => a.shiftId === allocatingTrip.shiftId && a.studentId === student.id);
                          showToast(
                            added?.status === "PENDING"
                              ? `${student.fullName} travels between campuses: sent to Super Admin for approval`
                              : `Allocated ${student.fullName} to ${tripShift?.name || "the shift"}`
                          );
                        }}
                      >
                        <UserPlus aria-hidden className="w-4 h-4" />
                        Allocate
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </Sheet>
  );
}

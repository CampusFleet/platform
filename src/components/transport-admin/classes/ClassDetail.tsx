"use client";

import React from "react";
import { Check, Pencil, Trash2, UserPlus, X } from "lucide-react";
import { Badge, Button, Card, EmptyState, IconButton, Segmented, Skeleton, Stat, cn } from "@/components/ui";
import type { store } from "@/lib/client-store";
import type { ClassItem } from "../StaffClassesView";

type FleetShift = ReturnType<typeof store.getShifts>[number];
export type ClassTab = "overview" | "shifts" | "students";

export interface ClassStudentItem {
  id: string;
  full_name: string;
  email: string;
  phone?: string;
}

export function ClassDetail({
  selectedClass,
  activeTab,
  onTab,
  fleetShifts,
  isSavingShiftSchedule,
  classStudents,
  isLoadingStudents,
  onEdit,
  onToggleStatus,
  onDelete,
  onAllocate,
  onRemoveTeacher,
  onToggleShift,
  onResetShifts,
}: {
  selectedClass: ClassItem | null;
  activeTab: ClassTab;
  onTab: (t: ClassTab) => void;
  fleetShifts: FleetShift[];
  isSavingShiftSchedule: boolean;
  classStudents: ClassStudentItem[];
  isLoadingStudents: boolean;
  onEdit: (c: ClassItem) => void;
  onToggleStatus: (c: ClassItem) => void;
  onDelete: (c: ClassItem) => void;
  onAllocate: () => void;
  onRemoveTeacher: (teacherId: string, teacherName: string) => void;
  onToggleShift: (shiftId: string, dayKey?: string) => void;
  onResetShifts: () => void;
}) {
  if (!selectedClass) {
    return (
      <Card>
        <EmptyState title="No class selected">Choose a class from the list to see its details and teachers.</EmptyState>
      </Card>
    );
  }

  const teachers = selectedClass.assignedTeachers || [];

  return (
    <Card className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-border">
        <div className="space-y-2 min-w-0">
          <h2 className="text-base font-semibold text-foreground">{selectedClass.name}</h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedClass.course && <Badge>{selectedClass.course}</Badge>}
            {(selectedClass.semester || selectedClass.year) && (
              <Badge>{[selectedClass.semester, selectedClass.year].filter(Boolean).join(" · ")}</Badge>
            )}
            {selectedClass.section && <Badge>Section {selectedClass.section}</Badge>}
            {selectedClass.specialization && selectedClass.specialization !== "Core" ? (
              <Badge tone="blue">{selectedClass.specialization} track</Badge>
            ) : (
              <Badge>Core</Badge>
            )}
            {selectedClass.isActive ? <Badge tone="green">Active</Badge> : <Badge tone="red">Inactive</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button variant="secondary" onClick={() => onEdit(selectedClass)}>
            <Pencil aria-hidden className="w-4 h-4" />
            Edit
          </Button>
          <Button variant="secondary" onClick={() => onToggleStatus(selectedClass)}>
            {selectedClass.isActive ? "Deactivate" : "Activate"}
          </Button>
          <Button variant="secondary" className="text-danger" onClick={() => onDelete(selectedClass)}>
            <Trash2 aria-hidden className="w-4 h-4" />
            Delete
          </Button>
        </div>
      </div>

      <Segmented
        label="Class sections"
        value={activeTab}
        onChange={onTab}
        options={[
          { value: "overview", label: "Overview and teachers" },
          { value: "shifts", label: "Shift schedule" },
          { value: "students", label: `Students (${selectedClass.studentCount ?? 0})` },
        ]}
      />

      {activeTab === "overview" && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Stat label="Students" value={selectedClass.studentCount ?? 0} />
            <Stat label="Teachers" value={teachers.length} />
            <Stat
              label="Lecture-time boarding check"
              value={<span className="text-base">{selectedClass.isActive ? "On" : "Off"}</span>}
              hint={selectedClass.isActive ? "Class is active" : "Class is inactive"}
            />
          </div>

          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: "Department", value: selectedClass.department },
              { label: "Program", value: selectedClass.course },
              { label: "Year and semester", value: [selectedClass.year, selectedClass.semester].filter(Boolean).join(" · ") },
              {
                label: "Section and track",
                value: selectedClass.section
                  ? `Sec ${selectedClass.section}${selectedClass.specialization ? ` (${selectedClass.specialization})` : ""}`
                  : "",
              },
            ].map((d) => (
              <div key={d.label} className="p-3 rounded-xl bg-subtle min-w-0">
                <dt className="text-xs text-muted-foreground">{d.label}</dt>
                <dd className="text-sm font-medium text-foreground truncate mt-0.5">{d.value || "Not set"}</dd>
              </div>
            ))}
          </dl>

          <section className="space-y-3" aria-labelledby="class-teachers-title">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 id="class-teachers-title" className="text-base font-semibold text-foreground">
                  Teachers ({teachers.length})
                </h3>
                <p className="text-xs text-muted-foreground">Teachers who advise or lecture this section.</p>
              </div>
              <Button onClick={onAllocate}>
                <UserPlus aria-hidden className="w-4 h-4" />
                Add teacher
              </Button>
            </div>

            {teachers.length > 0 ? (
              <ul className="space-y-2">
                {teachers.map((t) => (
                  <li key={t.id} className="p-3 rounded-xl border border-border flex items-center justify-between gap-3 min-w-0">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-foreground flex items-center gap-2 flex-wrap">
                        <span className="truncate">{t.fullName}</span>
                        {t.isPrimary && <Badge tone="blue">Primary advisor</Badge>}
                      </div>
                      {t.email && <div className="text-xs text-muted-foreground truncate">{t.email}</div>}
                    </div>
                    <IconButton
                      label={`Remove ${t.fullName} from class`}
                      icon={<Trash2 className="w-4 h-4" />}
                      className="text-danger"
                      onClick={() => onRemoveTeacher(t.id, t.fullName)}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No teachers yet" action={<Button variant="secondary" onClick={onAllocate}>Add teacher</Button>}>
                Add a teacher so they can see this class.
              </EmptyState>
            )}
          </section>
        </div>
      )}

      {activeTab === "shifts" && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-foreground">Shifts this section may book</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Every shift is allowed by default. Turn off a shift or a day to stop this section booking it.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {isSavingShiftSchedule && (
                <span role="status" className="text-xs text-muted-foreground">Saving…</span>
              )}
              <Button variant="secondary" onClick={onResetShifts}>Reset to all on</Button>
            </div>
          </div>

          {fleetShifts.length === 0 ? (
            <EmptyState title="No shifts set up">Create shifts in Shifts to control booking here.</EmptyState>
          ) : (
            <ul className="space-y-3">
              {fleetShifts.map((shift) => {
                const classSchedule = selectedClass.shiftSchedule || {};
                const shiftRule = classSchedule[shift.id] || { enabled: true, days: {} };
                const isMasterEnabled = shiftRule.enabled !== false;
                const daysRule = shiftRule.days || {};

                const shiftDays = shift.isSpecial
                  ? ["Saturday", "Sunday"]
                  : shift.shiftType === "EVENING"
                    ? ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]
                    : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

                return (
                  <li
                    key={shift.id}
                    className={cn("p-4 rounded-2xl border border-border", isMasterEnabled ? "bg-card" : "bg-subtle")}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-foreground">{shift.name}</span>
                          {shift.shiftType && <Badge>{shift.shiftType.charAt(0) + shift.shiftType.slice(1).toLowerCase()}</Badge>}
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {shift.startTime} – {shift.endTime}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Booking closes {shift.bookingCutoffMins} min before departure · Runs {shiftDays.map((d) => d.slice(0, 3)).join(", ")}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isMasterEnabled}
                        aria-label={`${shift.name} allowed for this section`}
                        onClick={() => onToggleShift(shift.id)}
                        className="shrink-0 inline-flex items-center gap-2 h-11 px-1 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="text-xs font-medium text-muted-foreground">{isMasterEnabled ? "On" : "Off"}</span>
                        <span className={cn("relative w-11 h-6 rounded-full transition-colors", isMasterEnabled ? "bg-success" : "bg-border")}>
                          <span
                            className={cn(
                              "absolute top-1 w-4 h-4 rounded-full bg-white transition-transform",
                              isMasterEnabled ? "translate-x-6" : "translate-x-1"
                            )}
                          />
                        </span>
                      </button>
                    </div>

                    {isMasterEnabled && (
                      <div className="mt-3 pt-3 border-t border-border">
                        <p className="text-xs font-medium text-muted-foreground mb-2">Days for this section</p>
                        <div className="flex items-center gap-2 flex-wrap">
                          {shiftDays.map((d) => {
                            const dayKey = d.toLowerCase();
                            const isDayEnabled = daysRule[dayKey] !== false;
                            return (
                              <button
                                key={d}
                                type="button"
                                aria-pressed={isDayEnabled}
                                aria-label={`${d}: ${isDayEnabled ? "allowed" : "not allowed"}`}
                                onClick={() => onToggleShift(shift.id, dayKey)}
                                className={cn(
                                  "h-11 px-3 rounded-xl text-sm font-medium inline-flex items-center gap-1.5 border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  isDayEnabled
                                    ? "bg-success-soft text-success border-success/30"
                                    : "bg-subtle text-muted-foreground border-border line-through"
                                )}
                              >
                                {isDayEnabled ? <Check aria-hidden className="w-4 h-4" /> : <X aria-hidden className="w-4 h-4" />}
                                {d.substring(0, 3)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {activeTab === "students" && (
        <div className="space-y-3" aria-busy={isLoadingStudents || undefined}>
          <p className="text-sm text-muted-foreground">
            Students enrolled in <span className="font-medium text-foreground">{selectedClass.name}</span>
          </p>
          {isLoadingStudents ? (
            <div className="space-y-2">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          ) : classStudents.length === 0 ? (
            <EmptyState title="No students in this class">Students appear here once they are assigned to this class.</EmptyState>
          ) : (
            <ul className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {classStudents.map((s) => (
                <li key={s.id} className="p-3 rounded-xl bg-subtle flex items-center justify-between gap-3 min-w-0">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-foreground truncate">{s.full_name}</div>
                    <div className="text-xs text-muted-foreground truncate">
                      {s.email || (s.phone ? `Phone ${s.phone}` : "No contact details")}
                    </div>
                  </div>
                  <Badge tone="green">Enrolled</Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

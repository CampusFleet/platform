"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import { ArrowLeft, Check, GraduationCap, X } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, IconButton, PageHeader } from "@/components/ui";
import { TeacherScheduleDayCard } from "./TeacherScheduleDayCard";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TEACHER_TIMETABLE_TOUR_ID, teacherTimetableTourSteps } from "@/lib/tours/teacher";
import { guideHref } from "@/lib/guides/guide-href";

export interface TeacherClassItem {
  id: string;
  name: string;
  course: string;
  semester: string;
  year: string;
  section: string;
  department?: string;
  specialization?: string;
  isPrimary?: boolean;
  isActive?: boolean;
  studentCount: number;
  activeCommuters: number;
}

export interface ShiftItem {
  id: string;
  name: string;
  type: string;
  start_time: string;
  end_time: string;
  direction?: string;
  is_special?: boolean;
}

export interface ClassShiftScheduleRow {
  id?: string;
  class_id: string;
  day_of_week: string;
  incoming_shift_id: string | null;
  outgoing_shift_id: string | null;
  is_today_off: boolean;
  notes?: string | null;
}

interface TeacherScheduleShiftViewProps {
  initialTeacher: {
    id: string;
    name: string;
    email?: string;
    role?: string;
  };
  initialClasses: TeacherClassItem[];
  initialShifts: ShiftItem[];
  initialSchedules: ClassShiftScheduleRow[];
}

const DAYS_OF_WEEK = [
  { key: "MONDAY", label: "Monday", short: "Mon" },
  { key: "TUESDAY", label: "Tuesday", short: "Tue" },
  { key: "WEDNESDAY", label: "Wednesday", short: "Wed" },
  { key: "THURSDAY", label: "Thursday", short: "Thu" },
  { key: "FRIDAY", label: "Friday", short: "Fri" },
  { key: "SATURDAY", label: "Saturday", short: "Sat" },
  { key: "SUNDAY", label: "Sunday", short: "Sun" },
];

export default function TeacherScheduleShiftView({
  initialTeacher,
  initialClasses,
  initialShifts,
  initialSchedules,
}: TeacherScheduleShiftViewProps) {
  // Selected active class
  const [selectedClassId, setSelectedClassId] = useState<string>(
    initialClasses[0]?.id || ""
  );

  // Schedules state keyed by `classId_dayOfWeek`
  const [schedulesMap, setSchedulesMap] = useState<
    Record<string, { incoming_shift_id: string | null; outgoing_shift_id: string | null; is_today_off: boolean; notes: string }>
  >(() => {
    const map: Record<string, any> = {};

    // Defaults from database
    initialSchedules.forEach((row) => {
      const key = `${row.class_id}_${row.day_of_week?.toUpperCase()}`;
      map[key] = {
        incoming_shift_id: row.incoming_shift_id || null,
        outgoing_shift_id: row.outgoing_shift_id || null,
        is_today_off: Boolean(row.is_today_off),
        notes: row.notes || "",
      };
    });

    // Populate defaults for any missing day per class
    const defaultIncoming =
      initialShifts.find((s) => s.direction === "HOME_TO_CAMPUS" || s.type === "MORNING")?.id ||
      initialShifts[0]?.id || "";
    const defaultOutgoing =
      initialShifts.find((s) => s.direction === "CAMPUS_TO_HOME" || s.type === "EVENING")?.id ||
      initialShifts[1]?.id ||
      defaultIncoming || "";
    const halfDayOutgoing =
      initialShifts.find((s) => s.type === "AFTERNOON" || (s.name || "").toLowerCase().includes("afternoon"))?.id ||
      defaultOutgoing;

    initialClasses.forEach((cls) => {
      DAYS_OF_WEEK.forEach((d) => {
        const key = `${cls.id}_${d.key}`;
        if (!map[key]) {
          const isSunday = d.key === "SUNDAY";
          const isSaturday = d.key === "SATURDAY";
          map[key] = {
            incoming_shift_id: isSunday ? null : defaultIncoming,
            outgoing_shift_id: isSunday ? null : isSaturday ? halfDayOutgoing : defaultOutgoing,
            is_today_off: isSunday,
            notes: "",
          };
        }
      });
    });

    return map;
  });

  // Bulk Apply Flag
  const [applyToAllClasses, setApplyToAllClasses] = useState(false);

  // Submission State
  const [isSaving, setIsSaving] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  useAutoTour(TEACHER_TIMETABLE_TOUR_ID, teacherTimetableTourSteps, initialClasses.length > 0);

  // Class currently selected
  const activeClass = useMemo(
    () => initialClasses.find((c) => c.id === selectedClassId) || initialClasses[0],
    [initialClasses, selectedClassId]
  );

  // Incoming vs Outgoing shift options
  const incomingShifts = useMemo(
    () =>
      initialShifts.filter(
        (s) => s.direction === "HOME_TO_CAMPUS" || s.type === "MORNING"
      ),
    [initialShifts]
  );

  const outgoingShifts = useMemo(
    () =>
      initialShifts.filter(
        (s) =>
          s.direction === "CAMPUS_TO_HOME" ||
          s.type === "EVENING" ||
          s.type === "AFTERNOON"
      ),
    [initialShifts]
  );

  // Determine current day of week in IST
  const currentDayKey = useMemo(() => {
    const istDate = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    const dayIndex = istDate.getUTCDay(); // 0 is Sunday, 1 is Monday ...
    const dayMap = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
    return dayMap[dayIndex];
  }, []);

  // Update a specific day's field
  const handleDayChange = (
    dayKey: string,
    field: "incoming_shift_id" | "outgoing_shift_id" | "is_today_off" | "notes",
    value: any
  ) => {
    if (!selectedClassId) return;
    const targetKey = `${selectedClassId}_${dayKey}`;

    setSchedulesMap((prev) => {
      const current = prev[targetKey] || {
        incoming_shift_id: null,
        outgoing_shift_id: null,
        is_today_off: false,
        notes: "",
      };

      const next = { ...current, [field]: value };
      // Turning a day on: fill the class's usual shifts (most used on its other on-days, else the
      // first incoming / evening outgoing shift), so the day is not saved as "on" with no bus.
      if (field === "is_today_off" && value === false) {
        const others = DAYS_OF_WEEK.map((d) => prev[`${selectedClassId}_${d.key}`]).filter((d) => d && !d.is_today_off);
        const most = (k: "incoming_shift_id" | "outgoing_shift_id") => {
          const n = new Map<string, number>();
          for (const d of others) if (d![k]) n.set(d![k]!, (n.get(d![k]!) || 0) + 1);
          return Array.from(n.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
        };
        if (!next.incoming_shift_id) next.incoming_shift_id = most("incoming_shift_id") || incomingShifts[0]?.id || null;
        if (!next.outgoing_shift_id) {
          next.outgoing_shift_id =
            most("outgoing_shift_id") || outgoingShifts.find((s) => s.type === "EVENING")?.id || outgoingShifts[0]?.id || null;
        }
      }
      return { ...prev, [targetKey]: next };
    });
  };

  // Preset Handlers
  const handleApplyPreset = (preset: "STANDARD" | "EXAM_HALFDAY" | "FULLDAY" | "ALL_OFF") => {
    if (!selectedClassId) return;

    const defaultIncoming =
      incomingShifts[0]?.id || initialShifts[0]?.id || "";
    const eveningOutgoing =
      outgoingShifts.find((s) => s.type === "EVENING")?.id ||
      outgoingShifts[0]?.id ||
      defaultIncoming || "";
    const halfDayOutgoing =
      outgoingShifts.find((s) => s.type === "AFTERNOON" || (s.name || "").toLowerCase().includes("afternoon"))?.id ||
      eveningOutgoing;

    const targetClassIds = applyToAllClasses
      ? initialClasses.map((c) => c.id)
      : [selectedClassId];

    setSchedulesMap((prev) => {
      const next = { ...prev };

      targetClassIds.forEach((cId) => {
        DAYS_OF_WEEK.forEach((d) => {
          const key = `${cId}_${d.key}`;
          const isSunday = d.key === "SUNDAY";
          const isSaturday = d.key === "SATURDAY";

          if (preset === "STANDARD") {
            next[key] = {
              incoming_shift_id: isSunday ? null : defaultIncoming,
              outgoing_shift_id: isSunday ? null : isSaturday ? halfDayOutgoing : eveningOutgoing,
              is_today_off: isSunday,
              notes: isSaturday ? "Saturday half-day session" : "",
            };
          } else if (preset === "EXAM_HALFDAY") {
            next[key] = {
              incoming_shift_id: isSunday ? null : defaultIncoming,
              outgoing_shift_id: isSunday ? null : halfDayOutgoing,
              is_today_off: isSunday,
              notes: "Mid-term / Exam half-day schedule",
            };
          } else if (preset === "FULLDAY") {
            next[key] = {
              incoming_shift_id: isSunday ? null : defaultIncoming,
              outgoing_shift_id: isSunday ? null : eveningOutgoing,
              is_today_off: isSunday,
              notes: "Full day lecture schedule",
            };
          } else if (preset === "ALL_OFF") {
            next[key] = {
              incoming_shift_id: null,
              outgoing_shift_id: null,
              is_today_off: true,
              notes: "Academic recess / No transit scheduled",
            };
          }
        });
      });

      return next;
    });

    setSuccessMessage(`Preset applied to ${targetClassIds.length === 1 ? "this class" : "all your classes"}. Press “Save timetable” to keep it.`);
  };

  // Submit and Save
  const handleSaveSchedule = async () => {
    if (!selectedClassId) return;

    setIsSaving(true);
    setSuccessMessage(null);
    setErrorMessage(null);

    const targetClassIds = applyToAllClasses
      ? initialClasses.map((c) => c.id)
      : [selectedClassId];

    // A day with classes needs at least one bus shift; otherwise students get no bus that day.
    const missing = DAYS_OF_WEEK.filter((d) => {
      const s = schedulesMap[`${selectedClassId}_${d.key}`];
      return s && !s.is_today_off && !s.incoming_shift_id && !s.outgoing_shift_id;
    }).map((d) => d.label);
    if (missing.length) {
      setErrorMessage(`Pick an incoming or outgoing shift for ${missing.join(", ")}, or mark ${missing.length === 1 ? "it" : "them"} as a day off.`);
      setIsSaving(false);
      return;
    }

    try {
      // Gather schedule array for selected class
      const schedulesPayload = DAYS_OF_WEEK.map((d) => {
        const key = `${selectedClassId}_${d.key}`;
        const dayState = schedulesMap[key] || {
          incoming_shift_id: null,
          outgoing_shift_id: null,
          is_today_off: false,
          notes: "",
        };

        return {
          day_of_week: d.key,
          incoming_shift_id: dayState.is_today_off ? null : dayState.incoming_shift_id,
          outgoing_shift_id: dayState.is_today_off ? null : dayState.outgoing_shift_id,
          is_today_off: dayState.is_today_off,
          notes: dayState.notes || null,
        };
      });

      const res = await fetch("/api/teacher/schedule-shift", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classIds: targetClassIds,
          schedules: schedulesPayload,
        }),
      });

      const result = await res.json();

      if (!res.ok || !result.success) {
        throw new Error(result.message || "Failed to update academic shift schedule.");
      }

      setSuccessMessage(
        result.message ||
          `Timetable saved for ${targetClassIds.length} ${targetClassIds.length === 1 ? "class" : "classes"}.`
      );
    } catch (err: any) {
      console.error("Save shift schedule error:", err);
      setErrorMessage(err.message || "Failed to save shift schedule. Please try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const presets: { key: "STANDARD" | "EXAM_HALFDAY" | "FULLDAY" | "ALL_OFF"; title: string; detail: string }[] = [
    { key: "STANDARD", title: "Standard week", detail: "Mon–Fri full day, Sat half day, Sun off" },
    { key: "EXAM_HALFDAY", title: "Exams / half day", detail: "Mon–Sat, early bus home" },
    { key: "FULLDAY", title: "Long week", detail: "Mon–Sat full day" },
    { key: "ALL_OFF", title: "Break", detail: "Every day off" },
  ];

  return (
    <div className="min-h-dvh bg-background text-foreground pb-24">
      <UnifiedAppHeader
        portalTitle="CampusFleet"
        portalSubtitle="Teacher desk"
        navLinks={[
          { href: "/teacher", label: "Teacher desk" },
          { href: "/teacher/attendance", label: "Attendance" },
          { href: "/teacher/schedule", label: "Timetable" },
          { href: "/teacher/gate-passes", label: "Gate passes" },
          { href: "/teacher/commute", label: "My commute" },
        ]}
      />

      <main id="main" className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        <PageHeader
          back={
            <Link
              href="/teacher"
              className="inline-flex items-center gap-1.5 h-11 -ml-2 px-2 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft aria-hidden className="w-4 h-4" />
              Teacher desk
            </Link>
          }
          title="Class timetable"
          description="The bus to campus and home, by day."
          info={{
            text: "Pick the bus to campus and the bus home for each day. Your students' bus passes follow this timetable.",
            href: guideHref("teacher"),
          }}
        />

        {successMessage && (
          <Alert
            tone="success"
            action={<IconButton size="sm" label="Dismiss" icon={<X className="w-4 h-4" />} onClick={() => setSuccessMessage(null)} />}
          >
            {successMessage}
          </Alert>
        )}
        {errorMessage && (
          <Alert
            tone="danger"
            action={<IconButton size="sm" label="Dismiss" icon={<X className="w-4 h-4" />} onClick={() => setErrorMessage(null)} />}
          >
            {errorMessage}
          </Alert>
        )}

        {initialClasses.length === 0 ? (
          <Card>
            <EmptyState
              icon={<GraduationCap className="w-6 h-6" />}
              title="No classes linked to you"
              action={
                <Link
                  href="/teacher"
                  className="inline-flex items-center justify-center h-11 px-4 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Back to teacher desk
                </Link>
              }
            >
              The timetable is set per class. Ask the transport office to link your classes to your profile.
            </EmptyState>
          </Card>
        ) : (
          <>
            <section aria-labelledby="schedule-classes" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="schedule-classes" className="text-base font-semibold text-foreground">
                  Your classes ({initialClasses.length})
                </h2>
                {initialClasses.length > 1 && (
                  <label className="flex items-center gap-3 min-h-11 text-sm text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyToAllClasses}
                      onChange={(e) => setApplyToAllClasses(e.target.checked)}
                      className="w-5 h-5 accent-primary"
                    />
                    Apply changes to all my classes
                  </label>
                )}
              </div>
              <div data-tour="teacher-schedule-classes" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {initialClasses.map((cls) => {
                  const isSelected = cls.id === selectedClassId;
                  return (
                    <button
                      key={cls.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setSelectedClassId(cls.id)}
                      className={`text-left p-4 rounded-2xl border bg-card transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        isSelected ? "border-primary ring-1 ring-primary/30" : "border-border hover:bg-subtle"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {cls.semester && <Badge>{cls.semester}</Badge>}
                            {cls.section && <Badge tone="blue">Section {cls.section}</Badge>}
                            {cls.isPrimary && <Badge tone="green">Primary</Badge>}
                          </div>
                          <h3 className="text-sm font-semibold text-foreground truncate">{cls.name}</h3>
                          <p className="text-xs text-muted-foreground truncate">
                            {[cls.course, cls.year].filter(Boolean).join(" · ") || "Course not set"}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="text-base font-semibold tabular-nums text-foreground">{cls.studentCount}</div>
                          <div className="text-xs text-muted-foreground">students</div>
                        </div>
                      </div>
                      <div className="mt-3 pt-3 border-t border-border flex items-center justify-between text-xs">
                        <span className="text-muted-foreground">
                          By bus: <span className="font-semibold text-foreground tabular-nums">{cls.activeCommuters}</span>
                        </span>
                        {isSelected ? (
                          <span className="text-primary font-semibold flex items-center gap-1">
                            <Check aria-hidden className="w-4 h-4" /> Selected
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Edit</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            <Card data-tour="teacher-schedule-presets">
              <CardHeader
                title="Quick presets"
                subtitle={`Applies to ${applyToAllClasses ? `all ${initialClasses.length} classes` : activeClass?.name || "this class"}. Save afterwards.`}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {presets.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => handleApplyPreset(p.key)}
                    className="min-h-11 px-3.5 py-2.5 rounded-xl border border-border bg-card hover:bg-subtle text-left flex flex-col gap-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="text-sm font-semibold text-foreground">{p.title}</span>
                    <span className="text-xs text-muted-foreground">{p.detail}</span>
                  </button>
                ))}
              </div>
            </Card>

            <section aria-labelledby="schedule-week" className="space-y-3">
              <h2 id="schedule-week" className="text-base font-semibold text-foreground">
                Week for {activeClass?.name}
              </h2>
              <ul className="space-y-3">
                {DAYS_OF_WEEK.map((day) => (
                  <TeacherScheduleDayCard
                    key={day.key}
                    day={day}
                    data={
                      schedulesMap[`${selectedClassId}_${day.key}`] || {
                        incoming_shift_id: null,
                        outgoing_shift_id: null,
                        is_today_off: day.key === "SUNDAY",
                        notes: "",
                      }
                    }
                    isToday={currentDayKey === day.key}
                    incomingShifts={incomingShifts}
                    outgoingShifts={outgoingShifts}
                    allShifts={initialShifts}
                    onChange={(field, value) => handleDayChange(day.key, field, value)}
                  />
                ))}
              </ul>
            </section>

            <div className="sticky bottom-[calc(env(safe-area-inset-bottom)+5rem)] md:bottom-4 z-20 bg-card border border-border rounded-2xl p-4 shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                Saving updates student passes and the crew&apos;s passenger lists.
              </p>
              <Button data-tour="teacher-schedule-save" size="lg" className="w-full sm:w-auto" loading={isSaving} onClick={handleSaveSchedule}>
                {!isSaving && <Check aria-hidden className="w-4 h-4" />}
                <span className="truncate">
                  {isSaving
                    ? "Saving…"
                    : applyToAllClasses
                    ? `Save timetable (all ${initialClasses.length} classes)`
                    : "Save timetable"}
                </span>
              </Button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

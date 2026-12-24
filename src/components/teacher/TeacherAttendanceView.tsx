"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import { Users, CheckCircle2, XCircle, Search, ArrowLeft, BusFront, MapPin, RefreshCw, X } from "lucide-react";
import { Badge, Button, Card, EmptyState, IconButton, Input, PageHeader, Segmented, Stat } from "@/components/ui";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TEACHER_ATTENDANCE_TOUR_ID, teacherAttendanceTourSteps } from "@/lib/tours/teacher";
import { guideHref } from "@/lib/guides/guide-href";

export interface StudentArrivalItem {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  photoUrl?: string;
  classId?: string;
  className?: string;
  stopName?: string;
  busNumber?: string;
  hasBoarded: boolean;
  boardedAt?: string | null;
  seatNumber?: string | null;
}

export interface AttendanceClassItem {
  id: string;
  name: string;
  course: string;
  semester: string;
  section: string;
  studentCount: number;
}

interface TeacherAttendanceViewProps {
  initialClasses: AttendanceClassItem[];
  initialArrivals: StudentArrivalItem[];
}

export default function TeacherAttendanceView({
  initialClasses,
  initialArrivals,
}: TeacherAttendanceViewProps) {
  const [selectedClassId, setSelectedClassId] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "PRESENT" | "ABSENT">("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [arrivals, setArrivals] = useState<StudentArrivalItem[]>(initialArrivals);
  const [isRefreshing, setIsRefreshing] = useState(false);
  useAutoTour(TEACHER_ATTENDANCE_TOUR_ID, teacherAttendanceTourSteps);

  // Filter arrivals by selected class, status, and search query
  const filteredArrivals = useMemo(() => {
    return arrivals.filter((student) => {
      // Class filter
      if (selectedClassId !== "ALL" && student.classId !== selectedClassId) {
        return false;
      }

      // Status filter
      if (statusFilter === "PRESENT" && !student.hasBoarded) return false;
      if (statusFilter === "ABSENT" && student.hasBoarded) return false;

      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesName = student.name?.toLowerCase().includes(q);
        const matchesBus = student.busNumber?.toLowerCase().includes(q);
        const matchesStop = student.stopName?.toLowerCase().includes(q);
        const matchesClass = student.className?.toLowerCase().includes(q);
        return matchesName || matchesBus || matchesStop || matchesClass;
      }

      return true;
    });
  }, [arrivals, selectedClassId, statusFilter, searchQuery]);

  // Aggregate stats
  const stats = useMemo(() => {
    const classScoped = selectedClassId === "ALL"
      ? arrivals
      : arrivals.filter((a) => a.classId === selectedClassId);

    const boarded = classScoped.filter((a) => a.hasBoarded).length;
    return {
      total: classScoped.length,
      present: boarded,
      absent: classScoped.length - boarded,
    };
  }, [arrivals, selectedClassId]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      const res = await fetch(`/api/teacher/today-arrivals?t=${Date.now()}`);
      const data = await res.json();
      if (data.success && data.arrivals) {
        setArrivals(data.arrivals);
      }
    } catch (err) {
      console.error("Refresh arrivals failed:", err);
    } finally {
      setIsRefreshing(false);
    }
  };

  const formatTime = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;

  const StatusBadge = ({ boarded }: { boarded: boolean }) =>
    boarded ? (
      <Badge tone="green">
        <CheckCircle2 aria-hidden className="w-3.5 h-3.5" /> Boarded
      </Badge>
    ) : (
      <Badge>
        <XCircle aria-hidden className="w-3.5 h-3.5" /> Not boarded
      </Badge>
    );

  return (
    <div className="min-h-dvh bg-background text-foreground pb-20">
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
      <main id="main" className="max-w-6xl mx-auto py-6 px-4 sm:px-6 space-y-5">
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
          title="Attendance and arrivals"
          description="Who boarded a bus today."
          info={{
            text: "Shows the students in your classes who were checked in on a bus today. Press Refresh to see the latest.",
            href: guideHref("teacher"),
          }}
          actions={
            <Button data-tour="teacher-attendance-refresh" variant="secondary" onClick={handleRefresh} loading={isRefreshing}>
              {!isRefreshing && <RefreshCw aria-hidden className="w-4 h-4" />}
              Refresh
            </Button>
          }
        />

        <div data-tour="teacher-attendance-stats" className="grid grid-cols-3 gap-3">
          <Stat label="Students" value={stats.total} />
          <Stat label="Boarded" value={stats.present} />
          <Stat label="Not boarded" value={stats.absent} />
        </div>

        <Card data-tour="teacher-attendance-filters" className="space-y-3">
          {initialClasses.length > 0 && (
            <Segmented
              label="Class"
              value={selectedClassId}
              onChange={setSelectedClassId}
              options={[{ value: "ALL", label: "All classes" }, ...initialClasses.map((c) => ({ value: c.id, label: c.name }))]}
            />
          )}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <Segmented
              label="Boarding status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: "ALL", label: `All (${stats.total})` },
                { value: "PRESENT", label: `Boarded (${stats.present})` },
                { value: "ABSENT", label: `Not boarded (${stats.absent})` },
              ]}
            />
            <div className="relative w-full sm:max-w-xs sm:ml-auto">
              <label htmlFor="attendance-search" className="sr-only">Search students</label>
              <Search aria-hidden className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="attendance-search"
                data-tour="teacher-attendance-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Student, bus or stop"
                className="pl-10 pr-12"
              />
              {searchQuery && (
                <IconButton label="Clear search" icon={<X className="w-4 h-4" />} onClick={() => setSearchQuery("")} className="absolute right-0 top-0" />
              )}
            </div>
          </div>
        </Card>

        <Card data-tour="teacher-attendance-list" className="p-0 sm:p-0 overflow-hidden" aria-busy={isRefreshing}>
          {filteredArrivals.length === 0 ? (
            <EmptyState icon={<Users className="w-6 h-6" />} title="No matching students">
              Change the filters, or refresh after the morning buses arrive.
            </EmptyState>
          ) : (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="bg-subtle border-b border-border text-xs font-medium text-muted-foreground">
                      <th scope="col" className="py-3 px-4">Student</th>
                      <th scope="col" className="py-3 px-4">Class</th>
                      <th scope="col" className="py-3 px-4">Stop</th>
                      <th scope="col" className="py-3 px-4">Bus</th>
                      <th scope="col" className="py-3 px-4">Boarded at</th>
                      <th scope="col" className="py-3 px-4 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredArrivals.map((student) => (
                      <tr key={student.id} className="hover:bg-subtle/60 transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3 min-w-0">
                            <img
                              src={getSafePhotoUrl(student.photoUrl)}
                              alt=""
                              className="w-9 h-9 shrink-0 rounded-full object-cover border border-border bg-subtle"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-foreground truncate">{student.name || "Name not set"}</div>
                              <div className="text-xs text-muted-foreground truncate max-w-[12rem]">
                                {student.email || student.phone || "No contact"}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-foreground">{student.className || "Not set"}</td>
                        <td className="py-3 px-4 text-muted-foreground">
                          <span className="flex items-center gap-1 min-w-0 max-w-[12rem]">
                            <MapPin aria-hidden className="w-4 h-4 shrink-0" />
                            <span className="truncate">{student.stopName || "Not set"}</span>
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          {student.busNumber ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                              <BusFront aria-hidden className="w-4 h-4 text-primary" />
                              Bus {student.busNumber}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">None</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-muted-foreground tabular-nums">{formatTime(student.boardedAt) ?? "None"}</td>
                        <td className="py-3 px-4 text-right">
                          <StatusBadge boarded={student.hasBoarded} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="md:hidden divide-y divide-border">
                {filteredArrivals.map((student) => (
                  <li key={student.id} className="p-4 flex items-start gap-3 min-w-0">
                    <img
                      src={getSafePhotoUrl(student.photoUrl)}
                      alt=""
                      className="w-10 h-10 shrink-0 rounded-full object-cover border border-border bg-subtle"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground truncate">{student.name || "Name not set"}</span>
                        <StatusBadge boarded={student.hasBoarded} />
                      </div>
                      <p className="text-xs text-muted-foreground truncate">
                        {student.className || "Class not set"} · {student.stopName || "Stop not set"}
                      </p>
                      {student.hasBoarded && (
                        <p className="text-xs text-foreground">
                          {student.busNumber ? `Bus ${student.busNumber}` : "Bus not recorded"}
                          {formatTime(student.boardedAt) ? ` · ${formatTime(student.boardedAt)}` : ""}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </main>
    </div>
  );
}

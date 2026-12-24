"use client";

import React from "react";
import Link from "next/link";
import { Clock, ShieldCheck, BusFront, Settings, ArrowRight, GraduationCap, CheckCircle2, ChevronRight } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Stat } from "@/components/ui";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TEACHER_HUB_TOUR_ID, teacherHubTourSteps } from "@/lib/tours/teacher";
import { guideHref } from "@/lib/guides/guide-href";

type HubModule = {
  title: string;
  description: string;
  icon: typeof Clock;
  href: string;
  badge: string;
  tone: "neutral" | "blue" | "green" | "amber";
};

export interface TeacherHubStats {
  assignedClassesCount: number;
  totalStudents: number;
  todayCommuters: number;
  todayBoarded: number;
  pendingGatePasses: number;
}

export interface TeacherClassOverview {
  id: string;
  name: string;
  course: string;
  semester: string;
  section: string;
  studentCount: number;
  activeCommuters: number;
  isPrimary?: boolean;
}

interface TeacherHubDashboardProps {
  teacher: {
    id: string;
    name: string;
    email?: string;
    role?: string;
  };
  stats: TeacherHubStats;
  classes: TeacherClassOverview[];
}

export default function TeacherHubDashboard({
  teacher,
  stats,
  classes,
}: TeacherHubDashboardProps) {
  useAutoTour(TEACHER_HUB_TOUR_ID, teacherHubTourSteps);
  const modules: Record<"attendance" | "timetable" | "gatePasses" | "commute" | "settings", HubModule> = {
    attendance: {
      title: "Attendance and arrivals",
      description: "See which students in your classes boarded a bus today.",
      icon: CheckCircle2,
      href: "/teacher/attendance",
      badge: `${stats.todayBoarded} boarded today`,
      tone: "green",
    },
    timetable: {
      title: "Class timetable",
      description: "Set the weekly arrival and departure shift for each class.",
      icon: Clock,
      href: "/teacher/schedule",
      badge: `${stats.assignedClassesCount} ${stats.assignedClassesCount === 1 ? "class" : "classes"}`,
      tone: "blue",
    },
    gatePasses: {
      title: "Gate passes",
      description: "Approve or reject early-leave requests from your students.",
      icon: ShieldCheck,
      href: "/teacher/gate-passes",
      badge: `${stats.pendingGatePasses} waiting`,
      tone: stats.pendingGatePasses > 0 ? "amber" : "neutral",
    },
    commute: {
      title: "My commute",
      description: "Your bus, seat, live location and boarding pass for today.",
      icon: BusFront,
      href: "/teacher/commute",
      badge: "Your pass",
      tone: "blue",
    },
    settings: {
      title: "Settings",
      description: "Pickup stop, alerts, emergency contacts and preferences.",
      icon: Settings,
      href: "/teacher/settings",
      badge: "Preferences",
      tone: "neutral",
    },
  };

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
      <main id="main" className="max-w-6xl mx-auto py-6 sm:py-8 px-4 sm:px-6 space-y-6">
        <PageHeader
          title="Teacher desk"
          description={teacher.name ? `Welcome, ${teacher.name}.` : undefined}
        />

        <div data-tour="teacher-hub-stats" className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Stat label="Classes" value={stats.assignedClassesCount} hint="Assigned to you" />
          <Stat label="Students" value={stats.totalStudents} hint="In your classes" />
          <Stat label="Arrived today" value={stats.todayBoarded} hint="Boarded a bus" />
          <Stat label="Gate passes" value={stats.pendingGatePasses} hint="Waiting for you" />
        </div>

        <section aria-labelledby="teacher-modules" className="space-y-3">
          <h2 id="teacher-modules" className="text-base font-semibold text-foreground">What do you need?</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
            <ModuleCard mod={modules.attendance} tour="teacher-hub-attendance" />
            <ModuleCard mod={modules.timetable} tour="teacher-hub-timetable" />
            <ModuleCard mod={modules.gatePasses} tour="teacher-hub-gate-passes" />
            <ModuleCard mod={modules.commute} tour="teacher-hub-commute" />
            <ModuleCard mod={modules.settings} />
          </div>
        </section>

        <Card>
          <CardHeader
            icon={<GraduationCap className="w-5 h-5" />}
            title="Your classes"
            info={{
              text: "The classes the transport office linked to your teacher profile. Ask them if a class is missing.",
              href: guideHref("teacher"),
            }}
            action={
              <Link
                href="/teacher/schedule"
                className="inline-flex items-center gap-1 h-11 px-3 rounded-xl text-sm font-semibold text-primary hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Timetable <ChevronRight aria-hidden className="w-4 h-4" />
              </Link>
            }
          />
          {classes.length === 0 ? (
            <EmptyState icon={<GraduationCap className="w-6 h-6" />} title="No classes yet">
              Ask the transport office to link your classes to your profile.
            </EmptyState>
          ) : (
            <ul className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {classes.map((cls) => (
                <li key={cls.id} className="p-3 rounded-xl bg-subtle flex items-center justify-between gap-3 min-w-0">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-foreground truncate">{cls.name}</div>
                    <div className="text-xs text-muted-foreground truncate">
                      {[cls.course, cls.section && `Section ${cls.section}`].filter(Boolean).join(" · ") || "Course not set"}
                    </div>
                  </div>
                  <div className="text-right shrink-0 text-xs">
                    <span className="block font-semibold text-foreground tabular-nums">{cls.studentCount} students</span>
                    <span className="block text-muted-foreground tabular-nums">{cls.activeCommuters} by bus</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </main>
    </div>
  );
}

/** One "What do you need?" card. `tour` sets data-tour on the link for the coach-mark tour. */
function ModuleCard({ mod, tour }: { mod: HubModule; tour?: string }) {
  const Icon = mod.icon;
  return (
    <Link
      href={mod.href}
      data-tour={tour}
      className="group flex flex-col justify-between gap-4 p-4 sm:p-5 bg-card border border-border hover:bg-subtle transition-colors rounded-2xl shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span aria-hidden className="w-10 h-10 rounded-xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center">
            <Icon className="w-5 h-5" />
          </span>
          <ArrowRight aria-hidden className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors" />
        </div>
        <h3 className="text-base font-semibold text-foreground">{mod.title}</h3>
        <p className="text-sm text-muted-foreground">{mod.description}</p>
      </div>
      <div>
        <Badge tone={mod.tone}>{mod.badge}</Badge>
      </div>
    </Link>
  );
}

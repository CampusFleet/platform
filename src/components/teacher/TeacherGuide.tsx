"use client";

import React from "react";
import { GuidePage } from "@/components/guide/GuidePage";
import { WelcomeGuide } from "@/components/guide/WelcomeGuide";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { teacherGuide } from "@/lib/guides/teacher";

/**
 * Client entry points for the teacher guide. The guide holds functions (`when`), which cannot be passed from a
 * Server Component as props. The teacher portal has no layout, so the help page brings the same header as the
 * other teacher screens.
 */
export function TeacherHelp() {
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
      <main id="main">
        <GuidePage guide={teacherGuide} />
      </main>
    </div>
  );
}

/** One-time welcome; safe to mount on several teacher screens (it shows once per account). */
export function TeacherWelcome() {
  return <WelcomeGuide guide={teacherGuide} />;
}

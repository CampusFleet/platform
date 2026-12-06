"use client";

import React from "react";
import { useConductorContext } from "@/components/conductor/ConductorContext";
import { ManifestTab } from "@/components/conductor/tabs/ManifestTab";
import { EmptyState } from "@/components/ui";
import { FileText } from "lucide-react";

export default function ManifestPage() {
  const { 
    activeTrip, bus, route, shift, tripBookings, students, stops,
    boardedCount, pendingCount, waitlistCount, roamingCount,
    onboardConfirmedCount, runningCount, outsideCount,
    activeDepartureAlert, triggerDepartureAlert, dismissDepartureAlert,
    showToast, markAttendance, refreshLiveState, isSyncing
  } = useConductorContext();

  if (!activeTrip) {
    return (
      <EmptyState className="mt-10" icon={<FileText className="w-6 h-6" />} title="No trip right now">
        The manifest appears here once you have a trip for today.
      </EmptyState>
    );
  }

  const handleMarkRoamingHold = async (studentId: string, bookingId: string) => {
    try {
      const res = await fetch("/api/boarding/roaming", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CHECK_IN_ROAMING",
          studentId,
          bookingId,
          tripId: activeTrip.id,
          busId: bus?.id,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const student = students.find(s => s.id === studentId || s.userId === studentId);
        showToast(`Seat held for ${student?.fullName || "the student"}. They can walk around campus until the bus leaves.`);
      }
    } catch {
      showToast("Could not hold the seat. Try again.", "error");
    }
  };

  return (
    <ManifestTab
      tripBookings={tripBookings}
      students={students}
      stops={stops}
      bus={bus}
      route={route}
      shift={shift}
      boardedCount={boardedCount}
      pendingCount={pendingCount}
      waitlistCount={waitlistCount}
      roamingCount={roamingCount}
      onboardConfirmedCount={onboardConfirmedCount}
      runningCount={runningCount}
      outsideCount={outsideCount}
      activeDepartureAlert={activeDepartureAlert}
      onTriggerDepartureAlert={triggerDepartureAlert}
      onDismissDepartureAlert={dismissDepartureAlert}
      onMarkAttendance={markAttendance}
      onMarkRoamingHold={handleMarkRoamingHold}
      onRefresh={refreshLiveState}
      isSyncing={isSyncing}
    />
  );
}

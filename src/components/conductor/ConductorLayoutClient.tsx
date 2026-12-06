"use client";
import { TodayRuns } from "./TodayRuns";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslation } from "@/components/common/LanguageProvider";
import { BusFront, AlertTriangle, QrCode, FileText, LayoutGrid, ShieldCheck, Home, Map as MapIcon, ScanFace, CircleHelp } from "lucide-react";
import { WelcomeGuide } from "@/components/guide/WelcomeGuide";
import { conductorGuide } from "@/lib/guides/conductor";
import { UnifiedAppHeader } from "@/components/common/UnifiedAppHeader";
import { MobileBottomNav } from "@/components/common/MobileBottomNav";
import { CrewLiveMap } from "./CrewLiveMap";
import { useConductorContext } from "./ConductorContext";
import { useAttendancePolicy } from "@/lib/attendance";
import { Badge, EmptyState, IconButton, cn } from "@/components/ui";
import { linkButton } from "./crewStyles";

/**
 * Conductor shell. The bus/trip comes from the transport manager's assignment; the conductor can
 * not switch runs: the current run is chosen on the server (TodayRuns shows the day).
 * The bottom of the screen is kept free for each page's main action (thumb reach), so the live map
 * opens from the header.
 */
export default function ConductorLayoutClient({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { t } = useTranslation();
  const { duty, currentUser, activeTrip, bus, shift, selectedTripId, setSelectedTripId } =
    useConductorContext();
  const { rules: attendanceRules } = useAttendancePolicy();
  const [isRadarOpen, setIsRadarOpen] = useState(false);
  const isManager = ["admin", "transport_admin", "transport_manager"].includes(currentUser?.role);

  const links = [
    { href: "/conductor", label: t("hub"), icon: Home },
    { href: "/conductor/manifest", label: t("manifest"), icon: FileText },
    { href: "/conductor/scanner", label: attendanceRules.conductorScannerRole === "PRIMARY" ? "Pass Scanner" : "Backup Scanner", icon: QrCode },
    { href: "/conductor/seat-map", label: t("seatMap"), icon: LayoutGrid },
    { href: "/conductor/late-requests", label: t("sosHalt"), icon: AlertTriangle },
    { href: "/conductor/audit", label: t("audit"), icon: ShieldCheck },
    ...(attendanceRules.isConductorBusQrActive ? [{ href: "/conductor/bus-qr", label: "Bus QR", icon: QrCode }] : []),
    { href: "/conductor/help", label: "How it works", icon: CircleHelp },
  ];
  // The help page works without a trip (new conductors read it before their first run).
  const isHelp = pathname.startsWith("/conductor/help");
  const title =
    pathname.includes("/scanner") ? "Pass Scanner"
    : pathname.includes("/manifest") ? "Passenger Manifest"
    : pathname.includes("/seat-map") ? "Live Seat Map"
    : pathname.includes("/late-requests") ? "SOS / Halt Requests"
    : pathname.includes("/audit") ? "Attendance Audit"
    : pathname.includes("/bus-qr") ? "Bus QR"
    : isHelp ? "How it works"
    : "Conductor Hub";

  const dutyTrips = duty?.trips || [];

  return (
    <div className="min-h-[100dvh] w-full overflow-x-clip bg-background text-foreground flex flex-col pb-24 md:pb-6">
      <UnifiedAppHeader
        role="conductor"
        portalTitle={title}
        portalSubtitle={bus ? `Bus ${bus.busNumber}${shift ? ` • ${shift.name}` : ""}` : "No trip assigned today"}
        navLinks={links}
        customActions={
          <div className="flex items-center gap-2 min-w-0">
            <Badge tone="green" className="hidden md:inline-flex">
              <ScanFace aria-hidden className="w-3.5 h-3.5" />
              {attendanceRules.modeLabel}
            </Badge>
            {activeTrip && duty?.trip && (
              <IconButton label="Live map" variant="secondary" icon={<MapIcon className="w-5 h-5" />} onClick={() => setIsRadarOpen(true)} />
            )}
            <Link href="/conductor/scanner" className={linkButton({ variant: "secondary", className: "px-3" })}>
              <QrCode aria-hidden className="w-5 h-5 text-primary" />
              <span className="hidden sm:inline">Scanner</span>
              <span className="sr-only sm:hidden">Scanner</span>
            </Link>
          </div>
        }
      />

      {/* Conductors: today's runs, read-only (current run is automatic). Managers: pick any bus/trip. */}
      {dutyTrips.length > 1 && (
        <div className="w-full bg-card border-b border-border px-4 py-2">
          <div className="max-w-6xl mx-auto">
            {isManager ? (
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar" role="group" aria-label="Choose a run">
                {dutyTrips.map((dt) => {
                  const selected = (selectedTripId || duty?.trip?.id) === dt.id;
                  return (
                    <button
                      key={dt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedTripId(dt.id)}
                      className={cn(
                        "shrink-0 h-11 px-3.5 rounded-xl text-sm font-medium flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected ? "bg-primary text-primary-foreground" : "bg-card border border-border text-foreground hover:bg-subtle"
                      )}
                    >
                      <span>Bus {dt.bus.busNumber} ·</span>
                      <span>{dt.shift?.name || "Trip"}</span>
                      {dt.shift?.startTime && <span className="tabular-nums opacity-80">{dt.shift.startTime}</span>}
                      {dt.status === "IN_PROGRESS" && (
                        <span className="inline-flex items-center gap-1 text-xs">
                          <span aria-hidden className="w-2 h-2 rounded-full bg-success" /> On road
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <TodayRuns trips={dutyTrips} currentId={activeTrip?.id} />
            )}
          </div>
        </div>
      )}
      <main id="main" className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 pb-20 sm:pb-24 min-w-0">
        {!activeTrip && !isHelp ? (
          <EmptyState className="mt-10" icon={<BusFront className="w-6 h-6" />} title="No trip assigned today">
            {duty?.me.staffId || isManager
              ? "The transport manager has not assigned you to a bus for today."
              : "Your login is not linked to a conductor profile yet. Ask the transport office to link it."}
          </EmptyState>
        ) : (
          children
        )}
      </main>

      <MobileBottomNav isPaymentApproved={true} navItems={links} />
      {/* Not over the full-screen scanner (it sits above sheets); it shows on the next conductor page instead. */}
      {!pathname.includes("/scanner") && <WelcomeGuide guide={conductorGuide} />}

      {isRadarOpen && activeTrip && duty?.trip && (
        <div className="fixed inset-0 z-50 bg-background flex flex-col" role="dialog" aria-modal="true" aria-label="Live map">
          <CrewLiveMap duty={duty!} onClose={() => setIsRadarOpen(false)} />
        </div>
      )}
    </div>
  );
}

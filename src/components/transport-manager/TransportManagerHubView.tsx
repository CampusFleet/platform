"use client";
import React, { useMemo } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Users,
  Navigation,
  BarChart3,
  GitMerge,
  Building2,
  Radio,
  ShieldAlert,
  ScanFace,
  QrCode,
  ScanLine,
  Layers,
  Video,
  History,
} from "lucide-react";
import type { HubModule } from "@/components/common/HubDashboardView";
import { Badge, PageHeader } from "@/components/ui";
import { useAttendancePolicy } from "@/lib/attendance";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TM_HUB_TOUR_ID, tmHubTourSteps } from "@/lib/tours/transport-manager";

type Tone = "neutral" | "blue" | "green" | "amber" | "red";
type Module = Omit<HubModule, "badgeColor"> & { badgeTone?: Tone };

export default function TransportManagerHubView() {
  const { mode, rules } = useAttendancePolicy();
  const attendanceIcon = useMemo(() => {
    const cls = "w-4 h-4 text-primary";
    switch (mode) {
      case "DYNAMIC_QR":
        return <QrCode aria-hidden className={cls} />;
      case "RFID":
        return <Radio aria-hidden className={cls} />;
      case "STATIC_QR":
        return <ScanLine aria-hidden className={cls} />;
      case "ALL":
        return <Layers aria-hidden className={cls} />;
      case "FACE_ID":
      default:
        return <ScanFace aria-hidden className={cls} />;
    }
  }, [mode]);
  const modules = useMemo<Module[]>(() => {
    const list: Module[] = [
      {
        title: "Scan a pass",
        description: "Scan a student's backup QR pass and board them on their own bus today.",
        icon: QrCode,
        href: "/transport-manager/scan",
      },
      {
        title: "Live fleet",
        description: "Every running bus on one screen: position, speed, delay and the conductor's view.",
        icon: Radio,
        href: "/transport-manager/live",
      },
      {
        title: "Bus monitor",
        description: "Per-bus recorder status, live cabin camera, recorded clips, alerts and boarding roster.",
        icon: Video,
        href: "/transport-manager/buses",
        badge: "Cameras",
        badgeTone: "blue",
      },
    ];
    // Security centre only when Face ID or ALL is active
    if (mode === "FACE_ID" || mode === "ALL") {
      list.push({
        title: "Security",
        description: "Door-camera alerts for people not on the roster, with evidence and actions.",
        icon: ShieldAlert,
        href: "/transport-manager/security",
        badge: "Face ID on",
        badgeTone: "red",
      });
    }
    list.push({
      title: "Bus crew",
      description: "Assign drivers and conductors to buses and shifts.",
      icon: Users,
      href: "/transport-manager/drivers",
    });
    list.push({
      title: "Teachers on the bus",
      description: "See which bus each teacher rides and change a teacher's route, stop or shifts.",
      icon: Users,
      href: "/transport-manager/teachers",
    });
    // RFID cards only when RFID is primary or hybrid
    if (rules.isRfidIssuancePrimary) {
      list.push({
        title: "RFID cards",
        description: "Pair cards to students, replace lost cards and see recent taps.",
        icon: Radio,
        href: "/transport-admin/rfid",
        badge: "RFID",
        badgeTone: "neutral",
      });
    }
    list.push(
      {
        title: "Today's trips",
        description: "Morning and evening trips, delays and halts.",
        icon: Navigation,
        href: "/transport-manager/trips",
      },
      {
        title: "Passenger demand",
        description: "Seat demand per route, so each route gets the right bus size.",
        icon: BarChart3,
        href: "/transport-manager/demand",
      },
      {
        title: "Combine buses",
        description: "Merge lightly used buses at a stop, or join two routes, using today's attendance.",
        icon: GitMerge,
        href: "/transport-manager/combine-buses",
      },
      {
        title: "Audit log",
        description: "Every change, with the name and role of the person who made it.",
        icon: History,
        href: "/transport-manager/audit",
      },
      {
        title: "Transport admin",
        description: "Student fees, pass approvals and accounts.",
        icon: Building2,
        href: "/transport-admin",
      }
    );
    return list;
  }, [mode, rules]);
  useAutoTour(TM_HUB_TOUR_ID, tmHubTourSteps);

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-4">
      <PageHeader
        title="Transport manager"
        description="Fleet, routes, seat demand and bus merging."
        actions={
          <Link
            data-tour="tm-hub-boarding-mode"
            href="/transport-admin/transit"
            className="inline-flex items-center gap-2 h-11 px-3 rounded-xl border border-border bg-card hover:bg-subtle text-sm font-medium text-foreground min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {attendanceIcon}
            <span className="text-muted-foreground">Boarding mode:</span>
            <span className="font-semibold truncate">{rules.modeLabel}</span>
          </Link>
        }
      />
      <ul data-tour="tm-hub-modules" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        {modules.map((mod) => {
          const Icon = mod.icon;
          return (
            <li key={mod.href + mod.title} className="min-w-0">
              <Link
                data-tour="tm-hub-module"
                href={mod.href}
                className="group flex h-full flex-col gap-3 p-4 sm:p-5 rounded-2xl bg-card border border-border shadow-sm hover:border-primary/50 transition-colors min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex items-center justify-between gap-2">
                  <span aria-hidden className="w-10 h-10 rounded-xl bg-primary/10 text-primary inline-flex items-center justify-center">
                    <Icon className="w-5 h-5" />
                  </span>
                  <span className="flex items-center gap-2">
                    {mod.badge && <Badge tone={mod.badgeTone}>{mod.badge}</Badge>}
                    <ArrowRight aria-hidden className="w-4 h-4 text-muted-foreground group-hover:text-foreground" />
                  </span>
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-foreground">{mod.title}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{mod.description}</p>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

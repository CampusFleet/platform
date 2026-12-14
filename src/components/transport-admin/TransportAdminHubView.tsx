"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { 
  BarChart3,
  Compass,
  CreditCard, 
  GraduationCap, 
  Wrench, 
  Shield, 
  BusFront,
  Route,
  Navigation,
  BookOpen,
  Radio,
  Banknote,
  Settings2,
  ScanFace,
  QrCode,
  ScanLine,
  Layers,
  Sliders,
  Cable,
  ArrowLeftRight,
} from "lucide-react";
import { HubDashboardView, HubModule } from "@/components/common/HubDashboardView";
import { useAttendancePolicy } from "@/lib/attendance";

export default function TransportAdminHubView() {
  const { mode, rules } = useAttendancePolicy();

  const attendanceIcon = useMemo(() => {
    switch (mode) {
      case "DYNAMIC_QR":
        return <QrCode aria-hidden className="w-4 h-4 text-primary" />;
      case "RFID":
        return <Radio aria-hidden className="w-4 h-4 text-primary" />;
      case "STATIC_QR":
        return <ScanLine aria-hidden className="w-4 h-4 text-warning" />;
      case "ALL":
        return <Layers aria-hidden className="w-4 h-4 text-success" />;
      case "FACE_ID":
      default:
        return <ScanFace aria-hidden className="w-4 h-4 text-primary" />;
    }
  }, [mode]);

  const modules = useMemo<HubModule[]>(() => {
    const list: HubModule[] = [
      {
        title: "Staff Payroll & Salaries",
        description: "Automate daily, weekly, or monthly salary payouts for staff via Razorpay. Configure base pay, bonuses, and banking/UPI credentials.",
        icon: Banknote,
        href: "/transport-admin/salary",
      },
      {
        title: "Live fleet",
        description: "Where every bus of your campuses is now, with its run and riders.",
        icon: Compass,
        href: "/transport-admin/live",
      },
      {
        title: "Smart Transit & Attendance",
        description: "Configure fleet attendance verification policy (Face ID, Dynamic QR, RFID, Door QR), walk distance limits, seat allocation, and bus consolidation.",
        icon: Settings2,
        href: "/transport-admin/transit",
        badge: rules.modeLabel,
        badgeColor:
          mode === "STATIC_QR"
            ? "bg-warning-soft text-warning border-warning/30"
            : mode === "ALL"
            ? "bg-success-soft text-success border-success/30"
            : undefined,
      },
    ];

    // Only display RFID Smart Cards card if RFID is primary or hybrid
    if (rules.isRfidIssuancePrimary) {
      list.push({
        title: "RFID Smart Cards",
        description: "Pair physical IoT cards to student IDs, replace lost tags, and monitor live terminal taps.",
        icon: Radio,
        href: "/transport-admin/rfid",
        badge: "Smart Cards",
              });
    }

    list.push(
      {
        title: "Bus Fleet",
        description: "Manage buses, vehicle registrations, seat layouts, and fleet telemetry units.",
        icon: BusFront,
        href: "/transport-admin/buses",
      },
      {
        title: "Bus Data Sources",
        description: "See and choose which device feeds each bus: live position, cameras, GPS unit, RFID reader and door cameras.",
        icon: Cable,
        href: "/transport-admin/data-sources",
      },
      {
        title: "Passenger demand",
        description: "Buses needed per route from registered riders, so each route gets the right bus size.",
        icon: BarChart3,
        href: "/transport-admin/demand",
      },
      {
        title: "Bus Routes Board",
        description: "Drag buses onto routes by rider demand, replace a bus that is not working, and tell riders when you publish.",
        icon: ArrowLeftRight,
        href: "/transport-admin/bus-routes",
      },
      {
        title: "Routes & Stops",
        description: "Manage bus corridors, pickup points, stop timings, and route geometry.",
        icon: Route,
        href: "/transport-admin/routes",
      },
      {
        title: "Today's Trips",
        description: "Monitor running morning and evening trips, track delays, and review halts.",
        icon: Navigation,
        href: "/transport-admin/trips",
      },
      {
        title: "Bus Fees & Reconciliation",
        description: "Reconcile Razorpay automated payments, verify student fee clearances, and manage the transport pass ledger.",
        icon: CreditCard,
        href: "/transport-admin/billing/approvals",
      },
      {
        title: mode === "FACE_ID" ? "Student Biometrics & Passes" : "Students & Passes",
        description:
          mode === "FACE_ID"
            ? "Search student photo directory, manage face biometric embeddings, and oversee bus seat reservations."
            : mode === "DYNAMIC_QR"
            ? "Search student directory, verify cryptographic QR pass eligibility, and manage seat reservations."
            : "Search student photo directory, view bus seat reservations, and manage student transport passes.",
        icon: GraduationCap,
        href: "/transport-admin/academics/students",
        badge: mode === "FACE_ID" ? "Face ID Enrolled" : undefined,
      },
      {
        title: "Classes & Batches",
        description: "Manage academic departments, student batches, sections, timetables, and class advisors.",
        icon: BookOpen,
        href: "/transport-admin/classes",
      },
      {
        title: "Bus Repairs",
        description: "Track workshop maintenance, engine servicing, and breakdown tickets.",
        icon: Wrench,
        href: "/transport-admin/maintenance",
      },
      {
        title: "Staff & Reports",
        description: "Manage driver and conductor logins, and download daily attendance reports.",
        icon: Shield,
        href: "/transport-admin/system/users",
      }
    );

    return list;
  }, [mode, rules]);

  const headerRight = (
    <Link
      href="/transport-admin/transit"
      className="inline-flex items-center gap-2 h-11 px-3 rounded-xl border border-border bg-card hover:bg-subtle text-sm font-medium text-foreground transition-colors min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      title="View or change the attendance mode in Transit policy"
    >
      {attendanceIcon}
      <span className="text-muted-foreground">Attendance:</span>
      <span className="font-semibold truncate">{rules.modeLabel}</span>
    </Link>
  );

  return (
    <HubDashboardView
      title="Transport Admin Desk"
      subtitle="Manage fee approvals, student passes, staff accounts, repairs, and fleet logistics."
      modules={modules}
      headerRight={headerRight}
    />
  );
}

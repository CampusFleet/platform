"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import { 
  History,
  Users,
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
  Banknote,
  ArrowLeftRight,
  Fuel,
  ShieldCheck,
} from "lucide-react";
import { HubDashboardView, HubModule } from "@/components/common/HubDashboardView";
import { useAttendancePolicy } from "@/lib/attendance";

export default function TransportAdminHubView() {
  const { mode } = useAttendancePolicy();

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
        title: "Bus crew",
        description: "Assign drivers and conductors to buses and shifts.",
        icon: Users,
        href: "/transport-admin/crew",
      },
      {
        title: "Teachers on the bus",
        description: "See which bus each teacher rides and change a teacher's route, stop or shifts.",
        icon: Users,
        href: "/transport-admin/teachers",
      },
      {
        title: "Audit log",
        description: "Every change, with the name and role of the person who made it.",
        icon: History,
        href: "/transport-admin/audit",
      },
    ];

    list.push(
      {
        title: "Bus Fleet",
        description: "Manage buses, vehicle registrations, seat layouts, and fleet telemetry units.",
        icon: BusFront,
        href: "/transport-admin/buses",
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
        title: "Shifts and trips",
        description: "Set each shift's times and booking cutoff, and see the runs of every shift with their bus and crew.",
        icon: Navigation,
        href: "/transport-admin/trips",
      },
      {
        title: "Fees and payments",
        description: "Every Razorpay payment, passes that need a check, and the semester fee of each zone.",
        icon: CreditCard,
        href: "/transport-admin/billing",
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
        title: "Student trust",
        description: "Students with repeated boarding incidents (card tapped twice, fake GPS), lowest score first, with a Call button.",
        icon: ShieldCheck,
        href: "/transport-admin/student-trust",
      },
      {
        title: "Fuel",
        description: "Fuel level, refuels, drops, km/L and cost of each bus, from the bus recorders. Set fuel prices here.",
        icon: Fuel,
        href: "/transport-admin/fuel",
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
  }, [mode]);

  return (
    <HubDashboardView
      title="Transport Admin Desk"
      subtitle="Manage fee approvals, student passes, staff accounts, repairs, and fleet logistics."
      modules={modules}
    />
  );
}

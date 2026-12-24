"use client";

import React, { useState } from "react";
import { store } from "@/lib/client-store";
import { formatDate } from "@/lib/utils";
import { Download, FileSpreadsheet, User } from "lucide-react";
import { Badge, Button, Card, CardHeader, EmptyState, PageHeader, Segmented } from "@/components/ui";

import type { Booking, Student, Bus } from "@/lib/types";
import { getSafePhotoUrl } from "@/lib/image-utils";

export interface StaffReportsProps {
  initialBookings?: Booking[];
  initialStudents?: Student[];
  initialBuses?: Bus[];
  initialPayments?: any[];
  initialMaintenance?: any[];
}

type ReportType = "ATTENDANCE" | "OCCUPANCY" | "REVENUE" | "MAINTENANCE";

const REPORT_TABS: { value: ReportType; label: string }[] = [
  { value: "ATTENDANCE", label: "Attendance" },
  { value: "OCCUPANCY", label: "Fleet and seats" },
  { value: "REVENUE", label: "Fee revenue" },
  { value: "MAINTENANCE", label: "Maintenance" },
];

function bookingTone(status: string): "green" | "blue" | "neutral" {
  if (status === "BOARDED") return "green";
  if (status === "CONFIRMED") return "blue";
  return "neutral";
}

function sentence(s?: string | null): string {
  if (!s) return "Not set";
  const lower = s.replace(/_/g, " ").toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export default function StaffReportsView({
  initialBookings = [],
  initialStudents = [],
  initialBuses = [],
  initialPayments = [],
  initialMaintenance = [],
}: StaffReportsProps = {}) {
  const [reportType, setReportType] = useState<ReportType>("ATTENDANCE");
  const [isExporting, setIsExporting] = useState(false);

  const bookings = initialBookings.length > 0 ? initialBookings : store.getBookings();
  const students = initialStudents.length > 0 ? initialStudents : store.getStudents();
  const buses = initialBuses.length > 0 ? initialBuses : store.getBuses();
  const payments = initialPayments.length > 0 ? initialPayments : store.getPayments();
  const maintenance = initialMaintenance.length > 0 ? initialMaintenance : store.getMaintenance();

  const handleExportCSV = () => {
    setIsExporting(true);
    setTimeout(() => {
      let csvContent = "";
      let filename = `campusfleet_${reportType.toLowerCase()}_report.csv`;

      if (reportType === "ATTENDANCE") {
        csvContent = "BookingCode,StudentName,Department,Seat,Status,BoardedAt,CreatedAt\n";
        bookings.forEach(b => {
          const s = students.find(stud => stud.id === b.studentId);
          csvContent += `"${b.bookingCode}","${s?.fullName || ""}","${s?.department || ""}","${b.seatNumber || `WL-${b.waitlistPosition}`}","${b.status}","${b.boardedAt || ""}","${b.createdAt}"\n`;
        });
      } else if (reportType === "OCCUPANCY") {
        csvContent = "BusNumber,Registration,Capacity,Status,GPS_ID\n";
        buses.forEach(b => {
          csvContent += `"${b.busNumber}","${b.registrationNo}",${b.capacity},"${b.status}","${b.gpsDeviceId}"\n`;
        });
      } else if (reportType === "REVENUE") {
        csvContent = "ReceiptNo,StudentName,PlanName,Amount,Method,Date,Status\n";
        payments.forEach(p => {
          csvContent += `"${p.receiptNumber}","${p.studentName}","${p.planName}",${p.amount},"${p.paymentMethod}","${p.createdAt}","${p.status}"\n`;
        });
      } else if (reportType === "MAINTENANCE") {
        csvContent = "BusNumber,ServiceType,Cost,OdometerKm,Center,ServiceDate,NextDue\n";
        maintenance.forEach(m => {
          csvContent += `"${m.busNumber}","${m.serviceType}",${m.cost},${m.odometerKm},"${m.serviceCenter}","${m.serviceDate}","${m.nextDueDate}"\n`;
        });
      }

      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute("download", filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setIsExporting(false);
    }, 600);
  };

  const currentLabel = REPORT_TABS.find(t => t.value === reportType)?.label ?? "";
  const thClass = "p-3 text-xs font-medium text-muted-foreground";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description="Download CSV files for transport audits, safety boards and finance."
        actions={
          <Button onClick={handleExportCSV} loading={isExporting}>
            <Download aria-hidden className="w-4 h-4" />
            {isExporting ? "Preparing CSV" : "Download CSV"}
          </Button>
        }
      />

      <Segmented label="Report type" value={reportType} onChange={setReportType} options={REPORT_TABS} />

      <Card>
        <CardHeader
          icon={<FileSpreadsheet className="w-5 h-5" />}
          title={`Preview: ${currentLabel}`}
          subtitle="The download is a standard CSV file."
        />

        {reportType === "ATTENDANCE" && (
          bookings.length === 0 ? (
            <EmptyState title="No bookings yet">Bookings appear here once students reserve seats.</EmptyState>
          ) : (
            <>
              <ul className="sm:hidden divide-y divide-border -mx-4">
                {bookings.map(b => {
                  const s = students.find(stud => stud.id === b.studentId);
                  return (
                    <li key={b.id} className="px-4 py-3 flex items-start gap-3 min-w-0">
                      <StudentPhoto student={s} />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <p className="text-sm font-semibold text-foreground truncate">{s?.fullName || "Name not set"}</p>
                          <Badge tone={bookingTone(b.status)}>{sentence(b.status)}</Badge>
                        </div>
                        <p className="text-xs text-muted-foreground truncate">
                          {s?.department || "Department not set"} · Seat {b.seatNumber || `WL-${b.waitlistPosition}`}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">
                          <span className="font-mono">{b.bookingCode}</span> ·{" "}
                          {b.boardedAt ? new Date(b.boardedAt).toLocaleTimeString() : formatDate(b.createdAt)}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="hidden sm:block overflow-x-auto -mx-5">
                <table className="w-full text-sm text-left">
                  <thead className="bg-subtle border-y border-border">
                    <tr>
                      <th className={thClass}>Booking code</th>
                      <th className={thClass}>Student</th>
                      <th className={thClass}>Department</th>
                      <th className={thClass}>Seat</th>
                      <th className={thClass}>Status</th>
                      <th className={thClass}>Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {bookings.map(b => {
                      const s = students.find(stud => stud.id === b.studentId);
                      return (
                        <tr key={b.id}>
                          <td className="p-3 font-mono font-semibold text-primary">{b.bookingCode}</td>
                          <td className="p-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <StudentPhoto student={s} />
                              <span className="font-semibold text-foreground truncate">{s?.fullName || "Name not set"}</span>
                            </div>
                          </td>
                          <td className="p-3 text-muted-foreground">{s?.department || "Not set"}</td>
                          <td className="p-3 font-mono font-semibold tabular-nums">{b.seatNumber || `WL-${b.waitlistPosition}`}</td>
                          <td className="p-3"><Badge tone={bookingTone(b.status)}>{sentence(b.status)}</Badge></td>
                          <td className="p-3 text-muted-foreground">
                            {b.boardedAt ? new Date(b.boardedAt).toLocaleTimeString() : formatDate(b.createdAt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )
        )}

        {reportType === "OCCUPANCY" && (
          buses.length === 0 ? (
            <EmptyState title="No buses yet">Add buses to the fleet to see them here.</EmptyState>
          ) : (
            <>
              <ul className="sm:hidden divide-y divide-border -mx-4">
                {buses.map(bus => (
                  <li key={bus.id} className="px-4 py-3 space-y-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <p className="text-sm font-semibold text-foreground truncate">Bus {bus.busNumber}</p>
                      <Badge>{sentence(bus.status)}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground truncate">
                      <span className="font-mono">{bus.registrationNo || "Registration not set"}</span> · {bus.capacity} seats
                      {bus.seatLayout ? ` · ${bus.seatLayout}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
              <div className="hidden sm:block overflow-x-auto -mx-5">
                <table className="w-full text-sm text-left">
                  <thead className="bg-subtle border-y border-border">
                    <tr>
                      <th className={thClass}>Bus</th>
                      <th className={thClass}>Registration</th>
                      <th className={thClass}>Capacity</th>
                      <th className={thClass}>Layout</th>
                      <th className={thClass}>Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {buses.map(bus => (
                      <tr key={bus.id}>
                        <td className="p-3 font-semibold">{bus.busNumber}</td>
                        <td className="p-3 font-mono">{bus.registrationNo || "Not set"}</td>
                        <td className="p-3 tabular-nums">{bus.capacity} seats</td>
                        <td className="p-3">{bus.seatLayout || "Not set"}</td>
                        <td className="p-3"><Badge>{sentence(bus.status)}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )
        )}

        {(reportType === "REVENUE" || reportType === "MAINTENANCE") && (
          <EmptyState
            title="No preview for this report"
            action={
              <Button variant="secondary" onClick={handleExportCSV} loading={isExporting}>
                <Download aria-hidden className="w-4 h-4" />
                Download CSV
              </Button>
            }
          >
            {reportType === "REVENUE"
              ? `${payments.length} payment records will be exported.`
              : `${maintenance.length} maintenance records will be exported.`}
          </EmptyState>
        )}
      </Card>
    </div>
  );
}

function StudentPhoto({ student }: { student?: Student }) {
  if (student?.photoUrl) {
    return (
      <img
        src={getSafePhotoUrl(student.photoUrl)}
        alt={student.fullName ? `Photo of ${student.fullName}` : "Student photo"}
        className="w-8 h-10 object-cover rounded-md border border-border shrink-0"
      />
    );
  }
  return (
    <div aria-hidden className="w-8 h-10 rounded-md border border-dashed border-border bg-subtle flex items-center justify-center shrink-0 text-muted-foreground">
      <User className="w-4 h-4" />
    </div>
  );
}

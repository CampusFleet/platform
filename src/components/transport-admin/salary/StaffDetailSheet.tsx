"use client";

import React from "react";
import { Bus, CreditCard, FileCheck2, Pencil, Send, ShieldCheck } from "lucide-react";
import { Badge, Button, Sheet } from "@/components/ui";
import type { StaffPayrollRecord } from "../StaffSalaryManagementView";
import { RoleBadge, StaffAvatar, freqLabel, inr, payoutDestination } from "./shared";

export function StaffDetailSheet({
  staff,
  onClose,
  onPay,
  onEditSalary,
  onPayout,
  onPayslip,
}: {
  staff: StaffPayrollRecord | null;
  onClose: () => void;
  onPay: (s: StaffPayrollRecord) => void;
  onEditSalary: (s: StaffPayrollRecord) => void;
  onPayout: (s: StaffPayrollRecord) => void;
  onPayslip: (s: StaffPayrollRecord) => void;
}) {
  return (
    <Sheet
      open={!!staff}
      onClose={onClose}
      title="Pay details"
      footer={
        staff && (
          <div className="space-y-2">
            <Button block size="lg" onClick={() => onPay(staff)}>
              <Send aria-hidden className="w-4 h-4" />
              Pay {inr(staff.netPayable)} now
            </Button>
            <div className="grid grid-cols-3 gap-2">
              <Button variant="secondary" onClick={() => onEditSalary(staff)}>
                <Pencil aria-hidden className="w-4 h-4" />
                Salary
              </Button>
              <Button variant="secondary" onClick={() => onPayout(staff)}>
                <CreditCard aria-hidden className="w-4 h-4" />
                Payout
              </Button>
              <Button variant="secondary" onClick={() => onPayslip(staff)}>
                <FileCheck2 aria-hidden className="w-4 h-4" />
                Payslip
              </Button>
            </div>
          </div>
        )
      }
    >
      {staff && (
        <div className="space-y-5">
          <div className="p-3 rounded-xl bg-subtle flex items-start gap-3 min-w-0">
            <StaffAvatar staff={staff} size="lg" />
            <div className="min-w-0 space-y-0.5">
              <p className="text-base font-semibold text-foreground flex items-center gap-1.5">
                <span className="truncate">{staff.fullName}</span>
                {staff.isVerified && (
                  <>
                    <ShieldCheck aria-hidden className="w-4 h-4 text-success shrink-0" />
                    <span className="sr-only">(payout details verified)</span>
                  </>
                )}
              </p>
              <p className="text-xs text-muted-foreground font-mono">{staff.employeeCode}</p>
              <p className="text-xs text-muted-foreground truncate">{[staff.email, staff.phone].filter(Boolean).join(" · ") || "No contact details"}</p>
              {staff.licenseNo && <p className="text-xs font-mono text-foreground">Driving licence {staff.licenseNo}</p>}
              <div className="pt-1"><RoleBadge role={staff.role} /></div>
            </div>
          </div>

          <section aria-labelledby="staff-pay-title" className="space-y-2">
            <h3 id="staff-pay-title" className="text-sm font-semibold text-foreground">Pay</h3>
            <dl className="p-3 rounded-xl bg-subtle space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Base pay</dt>
                <dd className="font-semibold tabular-nums">{inr(staff.baseSalary)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Pay cycle</dt>
                <dd className="font-medium">{freqLabel(staff.paymentFrequency)}</dd>
              </div>
              {staff.activeBonusAmount > 0 && (
                <div className="flex justify-between gap-2 text-success">
                  <dt>Bonus{staff.activeBonusReason ? ` (${staff.activeBonusReason})` : ""}</dt>
                  <dd className="font-semibold tabular-nums">+{inr(staff.activeBonusAmount)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-2 border-t border-border pt-2 text-base">
                <dt className="font-semibold">Net payable</dt>
                <dd className="font-bold tabular-nums text-primary">{inr(staff.netPayable)}</dd>
              </div>
            </dl>
            <p className="text-xs text-muted-foreground">Deductions (PF, TDS) are not recorded here.</p>
          </section>

          <section aria-labelledby="staff-payout-title" className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 id="staff-payout-title" className="text-sm font-semibold text-foreground">Paid to</h3>
              {staff.isPayoutConfigured ? <Badge tone="green">Details on file</Badge> : <Badge tone="amber">Not set</Badge>}
            </div>
            <dl className="p-3 rounded-xl bg-subtle space-y-2 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Method</dt>
                <dd className="font-medium">{staff.payoutMethod === "UPI" ? "UPI" : "Bank transfer (IMPS/NEFT)"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Account holder</dt>
                <dd className="font-medium">{staff.accountHolderName || "Not set"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Destination</dt>
                <dd className="font-mono break-all">{staff.isPayoutConfigured ? payoutDestination(staff, true) : "Not set"}</dd>
              </div>
            </dl>
          </section>

          {staff.completedTripsMonth > 0 && (
            <p className="p-3 rounded-xl bg-subtle flex items-center justify-between gap-2 text-sm">
              <span className="inline-flex items-center gap-2 text-foreground">
                <Bus aria-hidden className="w-4 h-4" />
                Trips this month
              </span>
              <span className="font-bold tabular-nums">{staff.completedTripsMonth}</span>
            </p>
          )}
        </div>
      )}
    </Sheet>
  );
}

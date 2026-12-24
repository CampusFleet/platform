"use client";

import React from "react";
import { FileCheck2, Receipt } from "lucide-react";
import { Button, Card, CardHeader, EmptyState } from "@/components/ui";
import type { PayoutTransaction, StaffPayrollRecord } from "../StaffSalaryManagementView";
import { PayoutStatusBadge } from "./SalaryBatchRun";
import { inr, roleLabel } from "./shared";

export function SalaryLedger({
  recentPayouts,
  staffList,
  onOpenPayslip,
}: {
  recentPayouts: PayoutTransaction[];
  staffList: StaffPayrollRecord[];
  onOpenPayslip: (staff: StaffPayrollRecord, tx: PayoutTransaction) => void;
}) {
  const thClass = "p-3 text-xs font-medium text-muted-foreground";
  return (
    <Card className="space-y-4">
      <CardHeader
        title="Payout history"
        subtitle="Every salary payout with its RazorpayX reference and payslip."
        action={<span className="text-xs text-muted-foreground">{recentPayouts.length} payouts</span>}
      />
      {recentPayouts.length === 0 ? (
        <EmptyState icon={<Receipt className="w-6 h-6" />} title="No payouts yet">
          Use Pay on a staff member, or pay a whole cycle, to see payouts here.
        </EmptyState>
      ) : (
        <>
          <ul className="lg:hidden divide-y divide-border -mx-4 sm:-mx-5">
            {recentPayouts.map((tx) => {
              const matchedStaff = staffList.find((s) => s.staffId === tx.staff_id);
              return (
                <li key={tx.id} className="px-4 sm:px-5 py-3 space-y-1.5 min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground truncate">
                        {matchedStaff?.fullName || "Staff member not found"}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        {roleLabel(tx.role)} · {tx.cycle_period || "Cycle not set"}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold tabular-nums">{inr(tx.net_amount)}</div>
                      <PayoutStatusBadge status={tx.status} />
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground font-mono truncate">
                    {tx.payout_ref} · {tx.recipient_masked || "Destination not set"}
                  </p>
                  {matchedStaff && (
                    <Button variant="secondary" onClick={() => onOpenPayslip(matchedStaff, tx)}>
                      <FileCheck2 aria-hidden className="w-4 h-4" />
                      Payslip
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="hidden lg:block overflow-x-auto -mx-5">
            <table className="w-full text-left text-sm">
              <thead className="bg-subtle border-y border-border">
                <tr>
                  <th className={thClass}>Reference</th>
                  <th className={thClass}>Staff</th>
                  <th className={thClass}>Role</th>
                  <th className={thClass}>Cycle</th>
                  <th className={`${thClass} text-right`}>Net amount</th>
                  <th className={thClass}>Paid to</th>
                  <th className={thClass}>RazorpayX payout ID</th>
                  <th className={thClass}>Status</th>
                  <th className={`${thClass} text-right`}>Payslip</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recentPayouts.map((tx) => {
                  const matchedStaff = staffList.find((s) => s.staffId === tx.staff_id);
                  return (
                    <tr key={tx.id} className="hover:bg-subtle/50">
                      <td className="p-3 font-mono font-semibold text-foreground">{tx.payout_ref}</td>
                      <td className="p-3">
                        {matchedStaff ? (
                          <>
                            <div className="font-medium text-foreground">{matchedStaff.fullName}</div>
                            <div className="text-xs text-muted-foreground font-mono">{matchedStaff.employeeCode}</div>
                          </>
                        ) : (
                          <span className="text-muted-foreground">Not found</span>
                        )}
                      </td>
                      <td className="p-3">{roleLabel(tx.role)}</td>
                      <td className="p-3">{tx.cycle_period || "Not set"}</td>
                      <td className="p-3 text-right font-bold tabular-nums">{inr(tx.net_amount)}</td>
                      <td className="p-3 text-xs font-mono text-muted-foreground">{tx.recipient_masked || "Not set"}</td>
                      <td className="p-3 text-xs font-mono text-muted-foreground">{tx.gateway_payout_id || "Not set"}</td>
                      <td className="p-3"><PayoutStatusBadge status={tx.status} /></td>
                      <td className="p-3 text-right">
                        {matchedStaff && (
                          <Button size="sm" variant="secondary" onClick={() => onOpenPayslip(matchedStaff, tx)}>
                            <FileCheck2 aria-hidden className="w-4 h-4" />
                            Payslip
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

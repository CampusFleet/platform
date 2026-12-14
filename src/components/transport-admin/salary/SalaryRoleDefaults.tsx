"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Select, Stat } from "@/components/ui";
import type { RoleSalaryDefault, StaffPayrollRecord } from "../StaffSalaryManagementView";
import { inr, roleLabel } from "./shared";

export function SalaryRoleDefaults({
  roleDefaults,
  staffList,
  outOfSyncCount,
  onSyncAll,
  onSave,
  onCascade,
}: {
  roleDefaults: RoleSalaryDefault[];
  staffList: StaffPayrollRecord[];
  outOfSyncCount: number;
  onSyncAll: () => void;
  onSave: (role: string, baseSalary: number, paymentFrequency: string, applyToExistingStaff: boolean) => Promise<void>;
  onCascade: (role: string) => Promise<void>;
}) {
  return (
    <div className="space-y-6">
      <Alert
        tone="info"
        title="Role pay rates"
        action={
          outOfSyncCount > 0 ? (
            <Button size="sm" variant="secondary" className="h-11 sm:h-9" onClick={onSyncAll}>
              <RefreshCw aria-hidden className="w-4 h-4" />
              Match {outOfSyncCount} staff
            </Button>
          ) : undefined
        }
      >
        Each role has a standard base salary. Saving with “Update existing staff” changes every staff member in that role straight away.
      </Alert>

      {roleDefaults.length === 0 ? (
        <Card>
          <EmptyState title="No role rates set up">Role pay rates appear here once they are added.</EmptyState>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {roleDefaults.map((rd) => (
            <RoleBenchmarkCard key={rd.role} rd={rd} staffList={staffList} onSave={onSave} onCascade={onCascade} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Rate for one role: staff count, commitment, out-of-sync warning and the edit form. */
function RoleBenchmarkCard({
  rd,
  staffList,
  onSave,
  onCascade,
}: {
  rd: RoleSalaryDefault;
  staffList: StaffPayrollRecord[];
  onSave: (role: string, baseSalary: number, paymentFrequency: string, applyToExistingStaff: boolean) => Promise<void>;
  onCascade: (role: string) => Promise<void>;
}) {
  const [baseSalary, setBaseSalary] = useState<number>(rd.base_salary);
  const [frequency, setFrequency] = useState<"DAILY" | "WEEKLY" | "MONTHLY">(rd.payment_frequency || "MONTHLY");
  const [applyToExistingStaff, setApplyToExistingStaff] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isCascading, setIsCascading] = useState<boolean>(false);

  useEffect(() => {
    setBaseSalary(rd.base_salary);
    setFrequency(rd.payment_frequency || "MONTHLY");
  }, [rd.base_salary, rd.payment_frequency]);

  const assignedStaff = useMemo(() => {
    return staffList.filter((s) => s.role.toLowerCase() === rd.role.toLowerCase());
  }, [staffList, rd.role]);

  const outOfSyncStaff = useMemo(() => {
    return assignedStaff.filter((s) => s.baseSalary !== rd.base_salary);
  }, [assignedStaff, rd.base_salary]);

  const totalPerCycle = useMemo(() => {
    return assignedStaff.length * baseSalary;
  }, [assignedStaff.length, baseSalary]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await onSave(rd.role, baseSalary, frequency, applyToExistingStaff);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCascade = async () => {
    setIsCascading(true);
    try {
      await onCascade(rd.role);
    } finally {
      setIsCascading(false);
    }
  };

  const label = roleLabel(rd.role);

  return (
    <Card className="space-y-4">
      <CardHeader title={label} subtitle={rd.description} action={<Badge>{assignedStaff.length} staff</Badge>} />

      <div className="grid grid-cols-2 gap-3">
        <Stat label="Staff in role" value={assignedStaff.length} />
        <Stat
          label={`Base pay per ${frequency === "DAILY" ? "day" : frequency === "WEEKLY" ? "week" : "month"}`}
          value={inr(totalPerCycle)}
          hint={`Staff × base salary, paid ${frequency === "DAILY" ? "daily" : frequency === "WEEKLY" ? "weekly" : "monthly"}`}
        />
      </div>

      {outOfSyncStaff.length > 0 ? (
        <Alert
          tone="warning"
          title={`${outOfSyncStaff.length} staff on a different rate`}
          action={
            <Button size="sm" variant="secondary" className="h-11 sm:h-9" loading={isCascading} onClick={handleCascade}>
              {!isCascading && <RefreshCw aria-hidden className="w-4 h-4" />}
              Apply {inr(rd.base_salary)}
            </Button>
          }
        >
          For example {inr(outOfSyncStaff[0].baseSalary)} instead of {inr(rd.base_salary)}.
        </Alert>
      ) : (
        <p className="flex items-center gap-2 text-sm text-success">
          <CheckCircle2 aria-hidden className="w-4 h-4 shrink-0" />
          {assignedStaff.length === 0 ? "No staff in this role yet." : `All ${assignedStaff.length} staff on this rate.`}
        </p>
      )}

      <form onSubmit={handleSave} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Base salary (₹)">
            <Input
              type="number"
              min="1000"
              step="500"
              inputMode="numeric"
              value={baseSalary}
              onChange={(e) => setBaseSalary(Number(e.target.value))}
              className="tabular-nums"
            />
          </Field>
          <Field label="Default pay cycle">
            <Select value={frequency} onChange={(e) => setFrequency(e.target.value as any)}>
              <option value="MONTHLY">Monthly</option>
              <option value="WEEKLY">Weekly</option>
              <option value="DAILY">Daily</option>
            </Select>
          </Field>
        </div>

        <label className="flex items-start gap-3 p-3 rounded-xl bg-subtle cursor-pointer">
          <input
            type="checkbox"
            checked={applyToExistingStaff}
            onChange={(e) => setApplyToExistingStaff(e.target.checked)}
            className="mt-0.5 w-5 h-5 rounded accent-primary shrink-0"
          />
          <span className="text-sm">
            <span className="font-medium text-foreground">Update existing staff ({assignedStaff.length})</span>
            <span className="block text-xs text-muted-foreground mt-0.5">
              Sets their base pay to {inr(baseSalary)} when you save.
            </span>
          </span>
        </label>

        {applyToExistingStaff && assignedStaff.length > 0 && baseSalary !== rd.base_salary && (
          <p className="flex items-start gap-2 text-xs text-warning">
            <AlertTriangle aria-hidden className="w-4 h-4 shrink-0" />
            This changes pay for {assignedStaff.length} staff.
          </p>
        )}

        <Button type="submit" block loading={isSaving}>
          {applyToExistingStaff ? `Save and update ${assignedStaff.length} staff` : "Save rate"}
        </Button>
      </form>
    </Card>
  );
}

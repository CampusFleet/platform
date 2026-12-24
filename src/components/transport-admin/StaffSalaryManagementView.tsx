"use client";
import { usePathname } from "next/navigation";

import React, { useState, useEffect, useMemo } from "react";
import { LayoutGrid, RefreshCw, Table as TableIcon, Zap } from "lucide-react";
import { useTheme } from "@/components/common/ThemeProvider";
import { Button, IconButton, PageHeader, Segmented, Stat, useConfirm, useToast } from "@/components/ui";
import { SalaryRoster } from "./salary/SalaryRoster";
import { SalaryRoleDefaults } from "./salary/SalaryRoleDefaults";
import { SalaryBatchRun } from "./salary/SalaryBatchRun";
import { SalaryLedger } from "./salary/SalaryLedger";
import { StaffDetailSheet } from "./salary/StaffDetailSheet";
import { BonusSheet, EditSalarySheet, PayoutDetailsSheet, PayslipSheet } from "./salary/SalaryForms";
import { inr, payoutDestination, roleLabel } from "./salary/shared";
import { guideHref } from "@/lib/guides/guide-href";

export interface StaffPayrollRecord {
  staffId: string;
  userId?: string;
  employeeCode: string;
  fullName: string;
  email: string;
  phone: string | null;
  photoUrl?: string | null;
  licenseNo?: string | null;
  role: string;
  category: string;
  isActive: boolean;
  staffCreatedAt?: string;
  baseSalary: number;
  paymentFrequency: "DAILY" | "WEEKLY" | "MONTHLY";
  payoutMethod: "BANK_ACCOUNT" | "UPI";
  accountHolderName: string;
  bankName: string;
  bankIfsc: string;
  bankAccountMasked?: string;
  upiIdMasked?: string;
  isPayoutConfigured: boolean;
  isVerified: boolean;
  activeBonusAmount: number;
  activeBonusReason?: string;
  netPayable: number;
  completedTripsMonth: number;
  totalPaidYtd: number;
  lastPayoutAt?: string;
  lastPayoutAmount?: number;
  lastPayoutStatus?: string;
}

export interface RoleSalaryDefault {
  role: string;
  base_salary: number;
  payment_frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  daily_allowance: number;
  trip_bonus_rate: number;
  description?: string;
}

export interface PayoutTransaction {
  id: string;
  payout_ref: string;
  staff_id: string;
  role: string;
  cycle_period: string;
  base_amount: number;
  bonus_amount: number;
  bonus_reason?: string;
  deductions?: number;
  net_amount: number;
  payment_frequency: string;
  payout_method: string;
  recipient_masked: string;
  status: "PAID" | "PENDING" | "PROCESSING" | "FAILED";
  gateway: string;
  gateway_payout_id?: string;
  paid_at?: string;
  created_at: string;
}


export default function StaffSalaryManagementView() {
  const helpHref = guideHref((usePathname() || "").split("/")[1] || "");
  const toast = useToast();
  const confirm = useConfirm();
  const { theme } = useTheme();

  // State
  const [loading, setLoading] = useState(true);
  const [staffList, setStaffList] = useState<StaffPayrollRecord[]>([]);
  const [roleDefaults, setRoleDefaults] = useState<RoleSalaryDefault[]>([]);
  const [recentPayouts, setRecentPayouts] = useState<PayoutTransaction[]>([]);
  const [stats, setStats] = useState<any>({});

  // Tabs & Views
  const [activeTab, setActiveTab] = useState<"ROSTER" | "ROLE_DEFAULTS" | "BATCH_RUN" | "LEDGER">("ROSTER");
  const [viewMode, setViewMode] = useState<"GRID" | "TABLE">("TABLE");

  // Filters & Multi-Selection
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [freqFilter, setFreqFilter] = useState("ALL");
  const [selectedStaffIds, setSelectedStaffIds] = useState<string[]>([]);

  // Slide-over Drawer: Staff 360° Profile
  const [drawerStaff, setDrawerStaff] = useState<StaffPayrollRecord | null>(null);

  // Modals
  const [editingStaff, setEditingStaff] = useState<StaffPayrollRecord | null>(null);
  const [editForm, setEditForm] = useState({
    baseSalary: 0,
    paymentFrequency: "MONTHLY" as "DAILY" | "WEEKLY" | "MONTHLY",
  });

  // Dedicated Staff Payout / Direct Deposit Credentials Modal
  const [editingPayoutStaff, setEditingPayoutStaff] = useState<StaffPayrollRecord | null>(null);
  const [payoutForm, setPayoutForm] = useState({
    payoutMethod: "BANK_ACCOUNT" as "BANK_ACCOUNT" | "UPI",
    accountHolderName: "",
    bankName: "",
bankIfsc: "",
    bankAccount: "",
    confirmBankAccount: "",
    upiId: "",
  });
  const [showAccountNumbers, setShowAccountNumbers] = useState(false);
  const [isSavingPayout, setIsSavingPayout] = useState(false);

  const [bonusModalStaff, setBonusModalStaff] = useState<StaffPayrollRecord | null>(null);
  const [bonusForm, setBonusForm] = useState({
    amount: 0,
    reason: "",
  });

  // Bulk Bonus Modal for Selected Staff
  const [isBulkBonusOpen, setIsBulkBonusOpen] = useState(false);
  const [bulkBonusForm, setBulkBonusForm] = useState({
    amount: 0,
    reason: "",
  });

  // Single Disburse Modal
  const [singleDisburseModalStaff, setSingleDisburseModalStaff] = useState<StaffPayrollRecord | null>(null);
  const [isProcessingDisburse, setIsProcessingDisburse] = useState(false);

  // Batch / Selected Disburse Wizard
  const [batchCycleFilter, setBatchCycleFilter] = useState<"ALL" | "DAILY" | "WEEKLY" | "MONTHLY">("MONTHLY");
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [isProcessingBatch, setIsProcessingBatch] = useState(false);
  const [batchResults, setBatchResults] = useState<any | null>(null);

  // Digital Payslip Modal
  const [payslipModalData, setPayslipModalData] = useState<{
    staff: StaffPayrollRecord;
    transaction?: PayoutTransaction;
  } | null>(null);

  // Fetch Payroll Data
  const fetchData = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/staff/salary/admin");
      const data = await res.json();
      if (data.success) {
        setStaffList(data.staffList || []);
        setRoleDefaults(data.roleDefaults || []);
        setRecentPayouts(data.recentPayouts || []);
        setStats(data.stats || {});
      }
    } catch (err) {
      console.error("Failed to load payroll data:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const showToast = (msg: string) => {
    toast(msg, { tone: "success" });
  };
  const showError = (msg: string) => {
    toast(msg, { tone: "error" });
  };

  // Filtered Staff
  const filteredStaff = useMemo(() => {
    return staffList.filter((s) => {
      const matchesSearch =
        s.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.employeeCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (s.licenseNo && s.licenseNo.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (s.phone && s.phone.includes(searchQuery));

      const matchesRole = roleFilter === "ALL" || s.role.toLowerCase() === roleFilter.toLowerCase();
      const matchesFreq = freqFilter === "ALL" || s.paymentFrequency === freqFilter;

      return matchesSearch && matchesRole && matchesFreq;
    });
  }, [staffList, searchQuery, roleFilter, freqFilter]);

  // Selected Staff records
  const selectedStaffRecords = useMemo(() => {
    const idSet = new Set(selectedStaffIds);
    return staffList.filter((s) => idSet.has(s.staffId));
  }, [staffList, selectedStaffIds]);

  const selectedTotalNet = useMemo(() => {
    return selectedStaffRecords.reduce((acc, s) => acc + s.netPayable, 0);
  }, [selectedStaffRecords]);

  // Role defaults mapped by lowercase role key
  const roleDefaultsMap = useMemo(() => {
    return new Map(roleDefaults.map((rd) => [rd.role.toLowerCase(), rd]));
  }, [roleDefaults]);

  // Out of sync staff members whose current base salary differs from role benchmark
  const outOfSyncStaffList = useMemo(() => {
    return staffList.filter((s) => {
      const rd = roleDefaultsMap.get(s.role.toLowerCase());
      return rd && s.baseSalary !== rd.base_salary;
    });
  }, [staffList, roleDefaultsMap]);

  // Handle Multi-Select Toggles
  const handleToggleSelectAll = () => {
    if (selectedStaffIds.length === filteredStaff.length) {
      setSelectedStaffIds([]);
    } else {
      setSelectedStaffIds(Array.from(new Set(filteredStaff.map((s) => s.staffId))));
    }
  };

  const handleToggleSelectRow = (staffId: string) => {
    setSelectedStaffIds((prev) => {
      if (prev.includes(staffId)) {
        return prev.filter((id) => id !== staffId);
      }
      return Array.from(new Set([...prev, staffId]));
    });
  };

  // Handle Edit Individual Salary
  const handleSaveIndividualSalary = async () => {
    if (!editingStaff) return;
    try {
      const res = await fetch("/api/staff/salary/admin/staff-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: editingStaff.staffId,
          baseSalary: editForm.baseSalary,
          paymentFrequency: editForm.paymentFrequency,
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(`Pay updated for ${editingStaff.fullName}.`);
        setEditingStaff(null);
        if (drawerStaff?.staffId === editingStaff.staffId) {
          setDrawerStaff({
            ...drawerStaff,
            baseSalary: editForm.baseSalary,
            paymentFrequency: editForm.paymentFrequency,
            netPayable: editForm.baseSalary + drawerStaff.activeBonusAmount,
          });
        }
        fetchData();
      } else {
        showError(data.error || "Failed to update salary");
      }
    } catch (err: any) {
      showError("Error: " + err.message);
    }
  };

  // Open Payout / Direct Deposit Credentials Modal
  const handleOpenPayoutModal = (staff: StaffPayrollRecord) => {
    setEditingPayoutStaff(staff);
    setPayoutForm({
      payoutMethod: staff.payoutMethod || "BANK_ACCOUNT",
      accountHolderName: staff.accountHolderName || staff.fullName || "",
      bankName: staff.bankName || "",
      bankIfsc: staff.bankIfsc || "",
      bankAccount: "",
      confirmBankAccount: "",
      upiId: "",
    });
    setShowAccountNumbers(false);
  };

  // Handle Save Payout Credentials
  const handleSavePayoutCredentials = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!editingPayoutStaff) return;

    if (payoutForm.payoutMethod === "BANK_ACCOUNT") {
      const cleanAcct = payoutForm.bankAccount.replace(/\s+/g, "");
      if (!payoutForm.bankName.trim()) {
        showError("Enter the bank name.");
        return;
      }
      if (!cleanAcct || cleanAcct.length < 8) {
        showError("Enter a bank account number with at least 8 digits.");
        return;
      }
      if (cleanAcct !== payoutForm.confirmBankAccount.replace(/\s+/g, "")) {
        showError("The two account numbers do not match.");
        return;
      }
      const cleanIfsc = payoutForm.bankIfsc.trim().toUpperCase();
      if (!cleanIfsc || cleanIfsc.length !== 11) {
        showError("Enter an 11-character IFSC code, for example SBIN0000726.");
        return;
      }
    } else {
      if (!payoutForm.upiId || !payoutForm.upiId.includes("@")) {
        showError("Enter a UPI ID, for example driver@oksbi.");
        return;
      }
    }

    setIsSavingPayout(true);
    try {
      const res = await fetch("/api/staff/salary/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: editingPayoutStaff.staffId,
          userId: editingPayoutStaff.userId,
          payoutMethod: payoutForm.payoutMethod,
          accountHolderName: payoutForm.accountHolderName.trim() || editingPayoutStaff.fullName,
          bankName: payoutForm.bankName.trim(),
          bankIfsc: payoutForm.bankIfsc.trim().toUpperCase(),
          bankAccount: payoutForm.bankAccount.trim(),
          upiId: payoutForm.upiId.trim().toLowerCase(),
        }),
      });

      const data = await res.json();
      if (data.success) {
        showToast(data.message || `Payout details saved for ${editingPayoutStaff.fullName}.`);
        setEditingPayoutStaff(null);

        // Optimistically update the drawer if currently viewing this staff
        if (drawerStaff?.staffId === editingPayoutStaff.staffId) {
          setDrawerStaff({
            ...drawerStaff,
            payoutMethod: payoutForm.payoutMethod,
            accountHolderName: payoutForm.accountHolderName.trim() || editingPayoutStaff.fullName,
            bankName: payoutForm.bankName.trim(),
            bankIfsc: payoutForm.bankIfsc.trim().toUpperCase(),
            bankAccountMasked: data.bankAccountMasked || (payoutForm.bankAccount ? `••••••••${payoutForm.bankAccount.slice(-4)}` : drawerStaff.bankAccountMasked),
            upiIdMasked: data.upiIdMasked || (payoutForm.upiId ? payoutForm.upiId : drawerStaff.upiIdMasked),
            isVerified: true,
          });
        }
        fetchData();
      } else {
        showError(data.error || "Failed to update payout credentials.");
      }
    } catch (err: any) {
      showError("Error saving payout details: " + err.message);
    } finally {
      setIsSavingPayout(false);
    }
  };

  // Handle Award Bonus
  const handleAwardBonus = async () => {
    if (!bonusModalStaff) return;
    try {
      const res = await fetch("/api/staff/salary/admin/staff-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffId: bonusModalStaff.staffId,
          bonusAmount: bonusForm.amount,
          bonusReason: bonusForm.reason,
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(`Bonus of ₹${bonusForm.amount.toLocaleString("en-IN")} added for ${bonusModalStaff.fullName}.`);
        setBonusModalStaff(null);
        if (drawerStaff?.staffId === bonusModalStaff.staffId) {
          setDrawerStaff({
            ...drawerStaff,
            activeBonusAmount: bonusForm.amount,
            activeBonusReason: bonusForm.reason,
            netPayable: drawerStaff.baseSalary + bonusForm.amount,
          });
        }
        fetchData();
      } else {
        showError(data.error || "Failed to award bonus");
      }
    } catch (err: any) {
      showError("Error: " + err.message);
    }
  };

  // Handle Bulk Bonus for Selected Staff
  const handleApplyBulkBonus = async () => {
    if (selectedStaffIds.length === 0) return;
    try {
      let updatedCount = 0;
      const failed: string[] = [];
      for (const id of selectedStaffIds) {
        const res = await fetch("/api/staff/salary/admin/staff-config", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            staffId: id,
            bonusAmount: bulkBonusForm.amount,
            bonusReason: bulkBonusForm.reason,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.success !== false) updatedCount++;
        else failed.push(id);
      }
      if (failed.length > 0) {
        showError(`Bonus added for ${updatedCount} of ${selectedStaffIds.length} staff. ${failed.length} failed; try them again.`);
        setSelectedStaffIds(failed);
        fetchData();
        return;
      }
      showToast(`Bonus of ₹${bulkBonusForm.amount.toLocaleString("en-IN")} added for ${updatedCount} staff.`);
      setIsBulkBonusOpen(false);
      setSelectedStaffIds([]);
      fetchData();
    } catch (err: any) {
      showError("Failed to apply bulk bonus: " + err.message);
    }
  };

  // Handle Single Disburse
  const handleExecuteSingleDisburse = async (target?: StaffPayrollRecord | null) => {
    const recipient = target ?? singleDisburseModalStaff;
    if (!recipient) return;
    setIsProcessingDisburse(true);
    try {
      const res = await fetch("/api/staff/salary/admin/disburse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "SINGLE",
          staffId: recipient.staffId,
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message || `Salary sent to ${recipient.fullName}.`);
        setSingleDisburseModalStaff(null);
        fetchData();
      } else {
        showError(data.error || "Disbursement failed");
      }
    } catch (err: any) {
      showError("Disbursement error: " + err.message);
    } finally {
      setIsProcessingDisburse(false);
    }
  };

  // Handle Disburse for Selected Staff
  const handleExecuteSelectedDisburse = async () => {
    if (selectedStaffIds.length === 0) return;
    const ok = await confirm({
      title: `Pay ${selectedStaffIds.length} staff ${inr(selectedTotalNet)}?`,
      message: "Salary is sent now through RazorpayX to each person's bank account or UPI ID. This cannot be undone here.",
      confirmLabel: `Pay ${selectedStaffIds.length} staff`,
    });
    if (!ok) return;
    setLoading(true);
    try {
      const res = await fetch("/api/staff/salary/admin/disburse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "SELECTED",
          staffIds: selectedStaffIds,
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message);
        setSelectedStaffIds([]);
        fetchData();
      } else {
        showError(data.error || "Batch execution failed");
      }
    } catch (err: any) {
      showError("Error: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  // Handle Batch Disburse Wizard (Tab 3)
  const handleExecuteBatchDisburse = async () => {
    setIsProcessingBatch(true);
    try {
      const res = await fetch("/api/staff/salary/admin/disburse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "BATCH",
          frequencyFilter: batchCycleFilter,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setBatchResults(data);
        setWizardStep(3);
        showToast(data.message);
        fetchData();
      } else {
        showError(data.error || "Batch execution failed");
      }
    } catch (err: any) {
      showError("Batch execution error: " + err.message);
    } finally {
      setIsProcessingBatch(false);
    }
  };

  // Role Default Form updates with optional automatic staff cascading
  const handleUpdateRoleDefault = async (
    role: string,
    baseSalary: number,
    paymentFrequency: any,
    applyToExistingStaff = true
  ) => {
    try {
      const res = await fetch("/api/staff/salary/admin/role-defaults", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role,
          baseSalary,
          paymentFrequency,
          applyToExistingStaff,
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message);
        await fetchData();
      } else {
        showError(data.error || "Failed to update benchmark");
      }
    } catch (err: any) {
      showError("Failed to update benchmark: " + err.message);
    }
  };

  // Explicit Cascade Action for a Role (synchronizes all active staff to role benchmark)
  const handleCascadeRoleBenchmark = async (role: string) => {
    try {
      const res = await fetch("/api/staff/salary/admin/role-defaults", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, action: "CASCADE" }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message);
        await fetchData();
      } else {
        showError(data.error || "Failed to cascade benchmark");
      }
    } catch (err: any) {
      showError("Failed to cascade benchmark: " + err.message);
    }
  };

  // Synchronize targeted or bulk selected staff to their role benchmark
  const handleSyncStaffToBenchmark = async (targetStaffIds: string[]) => {
    if (!targetStaffIds || targetStaffIds.length === 0) return;
    try {
      const res = await fetch("/api/staff/salary/admin/staff-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SYNC_TO_BENCHMARK",
          staffIds: targetStaffIds,
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message);
        setSelectedStaffIds([]);
        await fetchData();
      } else {
        showError(data.error || "Failed to sync staff to benchmark");
      }
    } catch (err: any) {
      showError("Error syncing to benchmark: " + err.message);
    }
  };

  // Helper: Open Payslip Modal
  const handleOpenPayslip = (staff: StaffPayrollRecord, tx?: PayoutTransaction) => {
    setPayslipModalData({ staff, transaction: tx });
  };

  // Money actions confirm first and name exactly what will happen (design.md section 2.6).
  const requestPay = async (staff: StaffPayrollRecord) => {
    const ok = await confirm({
      title: `Pay ${staff.fullName} ${inr(staff.netPayable)}?`,
      message: (
        <dl className="space-y-1">
          <div className="flex justify-between gap-2"><dt>Role</dt><dd className="text-foreground">{roleLabel(staff.role)}</dd></div>
          <div className="flex justify-between gap-2"><dt>Base pay</dt><dd className="text-foreground tabular-nums">{inr(staff.baseSalary)}</dd></div>
          {staff.activeBonusAmount > 0 && (
            <div className="flex justify-between gap-2"><dt>Bonus</dt><dd className="text-success tabular-nums">+{inr(staff.activeBonusAmount)}</dd></div>
          )}
          <div className="flex justify-between gap-2 border-t border-border pt-1 font-semibold text-foreground"><dt>Net transfer</dt><dd className="tabular-nums">{inr(staff.netPayable)}</dd></div>
          <div className="flex justify-between gap-2"><dt>Paid to</dt><dd className="text-foreground font-mono text-right break-all">{staff.isPayoutConfigured ? payoutDestination(staff) : "Not set"}</dd></div>
          <p className="pt-2">Sent now through RazorpayX. This cannot be undone here.</p>
        </dl>
      ),
      confirmLabel: `Pay ${inr(staff.netPayable)}`,
    });
    if (ok) await handleExecuteSingleDisburse(staff);
  };

  const requestBatch = async () => {
    const inCycle = staffList.filter((s) => batchCycleFilter === "ALL" || s.paymentFrequency === batchCycleFilter);
    const total = inCycle.reduce((acc, s) => acc + s.netPayable, 0);
    const ok = await confirm({
      title: `Pay ${inCycle.length} staff ${inr(total)}?`,
      message: "Every staff member in this pay cycle is paid now through RazorpayX. This cannot be undone here.",
      confirmLabel: "Send payouts",
    });
    if (ok) await handleExecuteBatchDisburse();
  };

  const requestSync = async (ids: string[]) => {
    if (!ids || ids.length === 0) return;
    const ok = await confirm({
      title: ids.length === 1 ? "Match role pay rate?" : `Match role pay rate for ${ids.length} staff?`,
      message: "Their base salary is changed to the current rate for their role.",
      confirmLabel: "Change pay",
    });
    if (ok) await handleSyncStaffToBenchmark(ids);
  };

  const requestCascade = async (role: string) => {
    const rd = roleDefaultsMap.get(role.toLowerCase());
    const ok = await confirm({
      title: `Apply ${inr(rd?.base_salary)} to every ${roleLabel(role).toLowerCase()}?`,
      message: "Base salary changes for everyone in this role.",
      confirmLabel: "Change pay",
    });
    if (ok) await handleCascadeRoleBenchmark(role);
  };

  const openEditSalary = (staff: StaffPayrollRecord) => {
    setEditingStaff(staff);
    setEditForm({
      baseSalary: staff.baseSalary,
      paymentFrequency: staff.paymentFrequency,
    });
  };

  const openBonus = (staff: StaffPayrollRecord) => {
    setBonusModalStaff(staff);
    setBonusForm({
      amount: staff.activeBonusAmount || 0,
      reason: staff.activeBonusReason || "",
    });
  };

  const readiness = Math.round(((stats.configuredCount || 0) / (stats.totalStaffCount || 1)) * 100);

  return (
    <div className="space-y-6 pb-20">
      <PageHeader
        title="Staff pay"
        description="Salaries, bonuses and payouts for staff."
        info={{ text: "Pay drivers, conductors, managers and admins through RazorpayX.", href: helpHref }}
        actions={
          <>
            <Button variant="secondary" onClick={fetchData} loading={loading}>
              {!loading && <RefreshCw aria-hidden className="w-4 h-4" />}
              Refresh
            </Button>
            <Button
              onClick={() => {
                setActiveTab("BATCH_RUN");
                setWizardStep(1);
              }}
            >
              <Zap aria-hidden className="w-4 h-4" />
              Pay a cycle
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat
          label="Monthly pay total"
          value={inr(stats.totalMonthlyObligation || 0)}
          hint={`Base + bonuses · ${stats.totalStaffCount || 0} staff`}
        />
        <Stat
          label="Staff"
          value={stats.totalStaffCount || 0}
          hint={`${stats.driverCount || 0} drivers · ${stats.conductorCount || 0} conductors · ${stats.managerCount || 0} managers`}
        />
        <div className="p-3 rounded-xl bg-card border border-border min-w-0">
          <div className="text-xs font-medium text-muted-foreground truncate">Ready to pay</div>
          <div className="mt-0.5 text-2xl font-bold tabular-nums text-foreground">{readiness}%</div>
          <div
            className="mt-1 w-full h-1.5 bg-subtle rounded-full overflow-hidden"
            role="progressbar"
            aria-label="Staff with bank or UPI details"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={readiness}
          >
            <div className="h-full bg-success rounded-full" style={{ width: `${readiness}%` }} />
          </div>
          <div className="text-xs text-muted-foreground truncate mt-1">
            {stats.configuredCount || 0} of {stats.totalStaffCount || 0} have bank or UPI details
          </div>
        </div>
        <Stat
          label="Paid this month"
          value={inr(stats.disbursedThisMonth || 0)}
          hint={`${recentPayouts.length} transfers`}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Payroll sections"
          value={activeTab}
          onChange={(t) => {
            setActiveTab(t);
            if (t === "BATCH_RUN") setWizardStep(1);
          }}
          options={[
            { value: "ROSTER", label: `Staff (${filteredStaff.length})` },
            { value: "ROLE_DEFAULTS", label: "Role rates" },
            { value: "BATCH_RUN", label: "Pay a cycle" },
            { value: "LEDGER", label: `History (${recentPayouts.length})` },
          ]}
        />
        {activeTab === "ROSTER" && (
          <div className="hidden lg:flex items-center gap-1" role="group" aria-label="Layout">
            <IconButton
              label="Table view"
              variant={viewMode === "TABLE" ? "secondary" : "ghost"}
              aria-pressed={viewMode === "TABLE"}
              icon={<TableIcon className="w-4 h-4" />}
              onClick={() => setViewMode("TABLE")}
            />
            <IconButton
              label="Card view"
              variant={viewMode === "GRID" ? "secondary" : "ghost"}
              aria-pressed={viewMode === "GRID"}
              icon={<LayoutGrid className="w-4 h-4" />}
              onClick={() => setViewMode("GRID")}
            />
          </div>
        )}
      </div>

      {activeTab === "ROSTER" && (
        <SalaryRoster
          loading={loading}
          filteredStaff={filteredStaff}
          roleDefaultsMap={roleDefaultsMap}
          outOfSyncStaffList={outOfSyncStaffList}
          searchQuery={searchQuery}
          onSearch={setSearchQuery}
          roleFilter={roleFilter}
          onRoleFilter={setRoleFilter}
          freqFilter={freqFilter}
          onFreqFilter={setFreqFilter}
          viewMode={viewMode}
          selectedStaffIds={selectedStaffIds}
          selectedCount={selectedStaffRecords.length}
          selectedTotalNet={selectedTotalNet}
          onToggleAll={handleToggleSelectAll}
          onToggleRow={handleToggleSelectRow}
          onClearSelection={() => setSelectedStaffIds([])}
          onBulkBonus={() => setIsBulkBonusOpen(true)}
          onPaySelected={handleExecuteSelectedDisburse}
          actions={{
            onOpen: setDrawerStaff,
            onEditSalary: openEditSalary,
            onBonus: openBonus,
            onPay: requestPay,
            onPayout: handleOpenPayoutModal,
            onSync: requestSync,
          }}
        />
      )}

      {activeTab === "ROLE_DEFAULTS" && (
        <SalaryRoleDefaults
          roleDefaults={roleDefaults}
          staffList={staffList}
          outOfSyncCount={outOfSyncStaffList.length}
          onSyncAll={() => requestSync(outOfSyncStaffList.map((s) => s.staffId))}
          onSave={handleUpdateRoleDefault}
          onCascade={requestCascade}
        />
      )}

      {activeTab === "BATCH_RUN" && (
        <SalaryBatchRun
          staffList={staffList}
          wizardStep={wizardStep}
          setWizardStep={setWizardStep}
          batchCycleFilter={batchCycleFilter}
          setBatchCycleFilter={setBatchCycleFilter}
          isProcessingBatch={isProcessingBatch}
          batchResults={batchResults}
          onExecute={requestBatch}
          onViewLedger={() => {
            setWizardStep(1);
            setActiveTab("LEDGER");
          }}
        />
      )}

      {activeTab === "LEDGER" && (
        <SalaryLedger recentPayouts={recentPayouts} staffList={staffList} onOpenPayslip={handleOpenPayslip} />
      )}

      <StaffDetailSheet
        staff={drawerStaff}
        onClose={() => setDrawerStaff(null)}
        onPay={requestPay}
        onEditSalary={openEditSalary}
        onPayout={handleOpenPayoutModal}
        onPayslip={(s) => handleOpenPayslip(s)}
      />

      <EditSalarySheet
        staff={editingStaff}
        form={editForm}
        setForm={setEditForm}
        onClose={() => setEditingStaff(null)}
        onSave={handleSaveIndividualSalary}
        onOpenPayout={(s) => {
          setEditingStaff(null);
          handleOpenPayoutModal(s);
        }}
      />

      <PayoutDetailsSheet
        staff={editingPayoutStaff}
        form={payoutForm}
        setForm={setPayoutForm}
        showAccountNumbers={showAccountNumbers}
        setShowAccountNumbers={setShowAccountNumbers}
        isSaving={isSavingPayout}
        onClose={() => setEditingPayoutStaff(null)}
        onSubmit={handleSavePayoutCredentials}
      />

      <BonusSheet
        open={!!bonusModalStaff}
        title={bonusModalStaff ? `Bonus for ${bonusModalStaff.fullName}` : "Bonus"}
        amountLabel="Bonus amount (₹)"
        form={bonusForm}
        setForm={setBonusForm}
        submitLabel="Add bonus"
        onClose={() => setBonusModalStaff(null)}
        onSubmit={handleAwardBonus}
      />

      <BonusSheet
        open={isBulkBonusOpen}
        title={`Bonus for ${selectedStaffIds.length} staff`}
        amountLabel="Bonus per person (₹)"
        form={bulkBonusForm}
        setForm={setBulkBonusForm}
        submitLabel={`Add to ${selectedStaffIds.length} staff`}
        onClose={() => setIsBulkBonusOpen(false)}
        onSubmit={handleApplyBulkBonus}
      />

      <PayslipSheet data={payslipModalData} onClose={() => setPayslipModalData(null)} />
    </div>
  );
}

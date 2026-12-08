"use client";

import React, { useState, useEffect, useMemo } from "react";
import { store } from "@/lib/client-store";
import * as XLSX from "xlsx";
import { Download, ExternalLink, RefreshCw, Search } from "lucide-react";
import type { Route, Bus as BusType, Student } from "@/lib/types";
import {
  Button,
  Card,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
  Stat,
  cn,
  useConfirm,
  useToast,
} from "@/components/ui";
import { FeeStream, FeeStudentGroups, type RowHandlers } from "./fee-approvals/FeeSubmissionList";
import { FeeInspectSheet, FeeRejectSheet, ReceiptPreviewSheet } from "./fee-approvals/FeeSheets";
import { rupees } from "./fee-approvals/shared";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TA_FEES_TOUR_ID, taFeesTourSteps } from "@/lib/tours/transport-admin";

interface StaffFeeApprovalsViewProps {
  initialUser?: any;
  initialRoutes?: Route[];
  initialBuses?: BusType[];
  initialStudents?: Student[];
}

export default function StaffFeeApprovalsView({
  initialUser,
  initialRoutes = [],
  initialBuses = [],
  initialStudents = [],
}: StaffFeeApprovalsViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [currentUser] = useState(initialUser || store.getCurrentUser());
  const [submissions, setSubmissions] = useState<any[]>([]);
  const [isLoadingSubmissions, setIsLoadingSubmissions] = useState(true);
  useAutoTour(TA_FEES_TOUR_ID, taFeesTourSteps, !isLoadingSubmissions);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [reverifyingId, setReverifyingId] = useState<string | null>(null);

  // Modals & Drawers
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [inspectSubmission, setInspectSubmission] = useState<any | null>(null);
  const [rejectModalId, setRejectModalId] = useState<string | null>(null);
  const [rejectPreset, setRejectPreset] = useState("Payment ID not found on Razorpay live gateway");
  const [rejectCustomNotes, setRejectCustomNotes] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Filters & State
  const [searchFilter, setSearchFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "PENDING_APPROVAL" | "RAZORPAY_AUTO" | "APPROVED" | "REJECTED">("ALL");
  const [routeFilter, setRouteFilter] = useState<string>("ALL");
  const [viewMode, setViewMode] = useState<"STUDENTS" | "STREAM">("STUDENTS");
  const [expandedStudentIds, setExpandedStudentIds] = useState<Set<string>>(new Set());

  const showToast = (text: string, type: "success" | "info" | "error" = "success") => {
    toast(text, { tone: type });
  };

  const copyToClipboard = (text: string, idKey: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedId(idKey);
    showToast(`Copied ${text}.`, "info");
    setTimeout(() => setCopiedId(null), 2000);
  };

  const fetchSubmissions = async () => {
    setIsLoadingSubmissions(true);
    try {
      const res = await fetch("/api/payments/approvals");
      const data = await res.json();
      if (data.success && Array.isArray(data.submissions)) {
        setSubmissions(data.submissions);
      }
    } catch (err) {
      console.error("Failed to fetch payment submissions:", err);
      showToast("Could not load payments. Try Refresh.", "error");
    } finally {
      setIsLoadingSubmissions(false);
    }
  };

  useEffect(() => {
    fetchSubmissions();
  }, []);

  const toggleStudentExpansion = (studentId: string) => {
    const newSet = new Set(expandedStudentIds);
    if (newSet.has(studentId)) {
      newSet.delete(studentId);
    } else {
      newSet.add(studentId);
    }
    setExpandedStudentIds(newSet);
  };

  const expandAll = () => {
    const allIds = new Set(filteredSubmissions.map((s) => s.student_id));
    setExpandedStudentIds(allIds);
  };

  const collapseAll = () => {
    setExpandedStudentIds(new Set());
  };

  // Re-verify with Razorpay S2S API
  const handleReverifyRazorpay = async (sub: any) => {
    setReverifyingId(sub.id);
    try {
      const res = await fetch("/api/payments/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId: sub.id,
          action: "REVERIFY_RAZORPAY",
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(`Razorpay confirmed: ${data.message}`, "success");
        fetchSubmissions();
        if (inspectSubmission?.id === sub.id) {
          setInspectSubmission((prev: any) => ({ ...prev, status: "APPROVED", auto_detected: true }));
        }
      } else {
        showToast(data.error || "Razorpay re-verification failed", "error");
      }
    } catch (err: any) {
      showToast(`Error: ${err.message}`, "error");
    } finally {
      setReverifyingId(null);
    }
  };

  // Manual Staff Approve Payment
  const handleApprovePayment = async (sub: any) => {
    setActionLoadingId(sub.id);
    try {
      const res = await fetch("/api/payments/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId: sub.id,
          action: "APPROVE",
          reviewedBy: currentUser?.fullName || currentUser?.email || "Transport Staff",
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(`Approved ${rupees(sub.amount)}${sub.full_name || sub.student_name ? ` for ${sub.full_name || sub.student_name}` : ""}.`, "success");
        fetchSubmissions();
        store.syncFromSupabase();
        if (inspectSubmission?.id === sub.id) {
          setInspectSubmission(null);
        }
      } else {
        showToast(data.error || "Approval failed", "error");
      }
    } catch (err: any) {
      showToast(`Error: ${err.message}`, "error");
    } finally {
      setActionLoadingId(null);
    }
  };

  // Reject Payment
  const handleRejectPayment = async () => {
    if (!rejectModalId) return;
    setActionLoadingId(rejectModalId);
    try {
      const finalReason = rejectCustomNotes.trim()
        ? `${rejectPreset} — Note: ${rejectCustomNotes.trim()}`
        : rejectPreset;

      const res = await fetch("/api/payments/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId: rejectModalId,
          action: "REJECT",
          rejectionReason: finalReason,
          reviewedBy: currentUser?.fullName || currentUser?.email || "Transport Staff",
        }),
      });
      const data = await res.json();
      if (data.success) {
        showToast("Payment rejected. The reason is saved.", "success");
        setRejectModalId(null);
        setRejectCustomNotes("");
        fetchSubmissions();
        if (inspectSubmission?.id === rejectModalId) {
          setInspectSubmission(null);
        }
      } else {
        showToast(data.error || "Rejection failed", "error");
      }
    } catch (err: any) {
      showToast(`Error: ${err.message}`, "error");
    } finally {
      setActionLoadingId(null);
    }
  };

  // Excel Audit Export
  const handleExportToExcel = () => {
    if (filteredSubmissions.length === 0) {
      showToast("Nothing to export with these filters.", "info");
      return;
    }

    const exportData = filteredSubmissions.map((sub, idx) => ({
      "S.No": idx + 1,
      "Student Roll No": sub.student_id_code || "N/A",
      "Student Name": sub.full_name || sub.student_name || "N/A",
      "Department": sub.department || "General",
      "Semester": sub.semester || "N/A",
      "Assigned Route": sub.primary_route_name || "N/A",
      "Pickup Stop": sub.primary_stop_name || "N/A",
      "Payment Policy": "Full Term Transport Fee",
      "Amount Paid (INR)": Number(sub.amount) || 0,
      "Payment Mode / Gateway": sub.gateway_source === "RAZORPAY_AUTO" ? "Razorpay Hosted S2S" : (sub.transaction_id?.startsWith("pay_") ? "Razorpay Gateway" : "Manual Bank UTR"),
      "Razorpay Txn ID": sub.transaction_id || "NOT_PROVIDED",
      "Razorpay Order ID": sub.receipt_number || "N/A",
      "Reconciliation Status": sub.auto_detected ? "AUTO-CLEARED" : sub.status,
      "Pass Active": sub.has_active_subscription ? "YES" : "NO",
      "Total Student Fee Due": Number(sub.total_fee_due) || 0,
      "Total Student Fee Paid": Number(sub.total_fee_paid) || 0,
      "Audited By": sub.reviewed_by || (sub.auto_detected ? "Razorpay Webhook Engine" : "Pending Audit"),
      "Audited At": sub.reviewed_at ? new Date(sub.reviewed_at).toLocaleString() : "-",
      "Submission Timestamp": new Date(sub.created_at).toLocaleString(),
      "Receipt URL": sub.receipt_url || "-",
    }));

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const colWidths = Object.keys(exportData[0] || {}).map((key) => ({
      wch: Math.max(key.length + 3, 14),
    }));
    worksheet["!cols"] = colWidths;

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Reconciliation Ledger");

    const todayStr = new Date().toISOString().split("T")[0];
    XLSX.writeFile(workbook, `CampusFleet_Razorpay_Reconciliation_${todayStr}.xlsx`);
    showToast("Excel file downloaded.", "success");
  };

  // Unique route list for filter
  const routeOptions = useMemo(() => {
    const uniqueRoutes = new Set<string>();
    submissions.forEach((s) => {
      if (s.primary_route_name) uniqueRoutes.add(s.primary_route_name);
    });
    initialRoutes.forEach((r) => {
      if (r.name) uniqueRoutes.add(r.name);
    });
    return [
      { value: "ALL", label: "All Bus Routes" },
      ...Array.from(uniqueRoutes).sort().map((r) => ({ value: r, label: r })),
    ];
  }, [submissions, initialRoutes]);

  // Filtered Submissions
  const filteredSubmissions = useMemo(() => {
    return submissions.filter((sub) => {
      // Status filter
      if (statusFilter === "PENDING_APPROVAL" && sub.status !== "PENDING_APPROVAL") return false;
      if (statusFilter === "APPROVED" && sub.status !== "APPROVED") return false;
      if (statusFilter === "REJECTED" && sub.status !== "REJECTED") return false;
      if (statusFilter === "RAZORPAY_AUTO" && !sub.auto_detected && !sub.transaction_id?.startsWith("pay_")) return false;

      // Route filter
      if (routeFilter !== "ALL" && sub.primary_route_name !== routeFilter) return false;

      // Search filter
      if (!searchFilter.trim()) return true;
      const q = searchFilter.toLowerCase();
      return (
        sub.full_name?.toLowerCase().includes(q) ||
        sub.student_name?.toLowerCase().includes(q) ||
        sub.student_id_code?.toLowerCase().includes(q) ||
        sub.department?.toLowerCase().includes(q) ||
        sub.transaction_id?.toLowerCase().includes(q) ||
        sub.receipt_number?.toLowerCase().includes(q) ||
        sub.primary_route_name?.toLowerCase().includes(q) ||
        sub.primary_stop_name?.toLowerCase().includes(q)
      );
    });
  }, [submissions, statusFilter, routeFilter, searchFilter]);

  // Group by student for Hierarchical View
  const groupedStudents = useMemo(() => {
    const groups: Record<string, { student: any; submissions: any[] }> = {};
    filteredSubmissions.forEach((sub) => {
      const studentId = sub.student_id;
      if (!groups[studentId]) {
        groups[studentId] = {
          student: {
            id: studentId,
            id_code: sub.student_id_code,
            full_name: sub.full_name || sub.student_name || "Name not set",
            photo_url: sub.photo_url,
            department: sub.department,
            semester: sub.semester,
            email: sub.email,
            phone: sub.phone,
            route_name: sub.primary_route_name,
            stop_name: sub.primary_stop_name,
            total_fee_due: Number(sub.total_fee_due) || 0,
            total_fee_paid: Number(sub.total_fee_paid) || 0,
            has_active_subscription: sub.has_active_subscription,
          },
          submissions: [],
        };
      }
      groups[studentId].submissions.push(sub);
    });
    return Object.values(groups);
  }, [filteredSubmissions]);

  // Executive KPI Aggregates
  const totalSubmissionsCount = submissions.length;
  const pendingCount = submissions.filter((s) => s.status === "PENDING_APPROVAL").length;
  const approvedList = submissions.filter((s) => s.status === "APPROVED");
  const approvedCount = approvedList.length;
  const razorpayAutoCount = submissions.filter((s) => s.auto_detected || s.transaction_id?.startsWith("pay_")).length;
  const rejectedCount = submissions.filter((s) => s.status === "REJECTED").length;
  const totalApprovedAmount = approvedList.reduce((acc, s) => acc + (Number(s.amount) || 0), 0);

  const autoReconciliationRate = totalSubmissionsCount > 0
    ? Math.round((razorpayAutoCount / totalSubmissionsCount) * 100)
    : null;

  const approveWithConfirm = async (sub: any) => {
    const name = sub.full_name || sub.student_name || "this student";
    const ok = await confirm({
      title: `Approve ${rupees(sub.amount)} from ${name}?`,
      message: `Reference ${sub.transaction_id || "not set"}. Their transport pass is issued straight away.`,
      confirmLabel: "Approve payment",
    });
    if (ok) await handleApprovePayment(sub);
  };

  const openReject = (sub: any) => {
    setRejectModalId(sub.id);
    setRejectCustomNotes("");
  };

  const handlers: RowHandlers = {
    actionLoadingId,
    reverifyingId,
    copiedId,
    onCopy: copyToClipboard,
    onInspect: setInspectSubmission,
    onApprove: approveWithConfirm,
    onReject: openReject,
    onReverify: handleReverifyRazorpay,
    onPreviewImage: setPreviewImageUrl,
  };

  const rejectingSub = rejectModalId ? submissions.find((s) => s.id === rejectModalId) ?? null : null;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16">
      <PageHeader
        title="Payment approvals"
        description="Match Razorpay and bank payments to students, then approve to issue their pass. Full-term payments only."
        actions={
          <>
            <a
              href="https://dashboard.razorpay.com/app/payments"
              target="_blank"
              rel="noopener noreferrer"
              className="h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Razorpay dashboard
              <ExternalLink aria-hidden className="w-4 h-4" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
            <Button variant="secondary" onClick={handleExportToExcel}>
              <Download aria-hidden className="w-4 h-4" />
              Export Excel
            </Button>
            <IconButton
              label="Refresh payments"
              variant="secondary"
              disabled={isLoadingSubmissions}
              icon={<RefreshCw className={cn("w-4 h-4", isLoadingSubmissions && "animate-spin")} />}
              onClick={fetchSubmissions}
            />
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-tour="transport-admin-fee-stats">
        <Stat label="Approved revenue" value={`₹${totalApprovedAmount.toLocaleString("en-IN")}`} hint={`${approvedCount} passes cleared`} />
        <Stat
          label="Razorpay automatic"
          value={razorpayAutoCount}
          hint={autoReconciliationRate === null ? "No payments yet" : `${autoReconciliationRate}% matched automatically`}
        />
        <Stat
          label="Waiting for review"
          value={pendingCount}
          hint={pendingCount === 0 ? "Nothing to review" : "Needs staff check"}
          className={pendingCount > 0 ? "border-warning/50 bg-warning-soft/40" : undefined}
        />
        <Stat label="All payments" value={totalSubmissionsCount} hint={`${rejectedCount} rejected`} />
      </div>

      <Card className="space-y-5">
        <div className="space-y-3" data-tour="transport-admin-fee-filters">
          <Segmented
            label="Filter by status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: "ALL", label: `All (${totalSubmissionsCount})` },
              { value: "PENDING_APPROVAL", label: `To review (${pendingCount})` },
              { value: "RAZORPAY_AUTO", label: `Razorpay (${razorpayAutoCount})` },
              { value: "APPROVED", label: `Approved (${approvedCount})` },
              { value: "REJECTED", label: `Rejected (${rejectedCount})` },
            ]}
          />
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
            <Field label="Search">
              <div className="relative">
                <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  type="search"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Name, roll no., pay_ ID or UTR"
                  autoComplete="off"
                  className="pl-9"
                />
              </div>
            </Field>
            <Field label="Route">
              <Select value={routeFilter} onChange={(e) => setRouteFilter(e.target.value)}>
                {routeOptions.map((o) => <option key={o.value} value={o.value}>{o.value === "ALL" ? "All routes" : o.label}</option>)}
              </Select>
            </Field>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented
              label="View"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: "STUDENTS", label: "By student" },
                { value: "STREAM", label: "All payments" },
              ]}
            />
            {viewMode === "STUDENTS" && (
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" className="h-11 sm:h-9" onClick={expandAll}>Expand all</Button>
                <Button size="sm" variant="ghost" className="h-11 sm:h-9" onClick={collapseAll}>Collapse all</Button>
              </div>
            )}
          </div>
        </div>

        {isLoadingSubmissions && submissions.length === 0 ? (
          <div className="space-y-3" aria-busy>
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
            <Skeleton className="h-20" />
          </div>
        ) : filteredSubmissions.length === 0 ? (
          <EmptyState
            title="No payments found"
            action={
              submissions.length > 0 ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setStatusFilter("ALL");
                    setRouteFilter("ALL");
                    setSearchFilter("");
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          >
            {submissions.length === 0 ? "Student payments appear here once they are submitted." : "No payments match these filters."}
          </EmptyState>
        ) : viewMode === "STUDENTS" ? (
          <FeeStudentGroups groups={groupedStudents} expandedIds={expandedStudentIds} onToggle={toggleStudentExpansion} handlers={handlers} />
        ) : (
          <FeeStream submissions={filteredSubmissions} handlers={handlers} />
        )}
      </Card>

      <FeeInspectSheet
        sub={inspectSubmission}
        onClose={() => setInspectSubmission(null)}
        copiedId={copiedId}
        onCopy={copyToClipboard}
        onPreviewImage={setPreviewImageUrl}
        reverifyingId={reverifyingId}
        actionLoadingId={actionLoadingId}
        onReverify={handleReverifyRazorpay}
        onApprove={approveWithConfirm}
        onReject={openReject}
      />

      <FeeRejectSheet
        open={!!rejectModalId}
        sub={rejectingSub}
        onClose={() => setRejectModalId(null)}
        preset={rejectPreset}
        onPreset={setRejectPreset}
        notes={rejectCustomNotes}
        onNotes={setRejectCustomNotes}
        onConfirm={handleRejectPayment}
        loading={actionLoadingId === rejectModalId}
      />

      <ReceiptPreviewSheet url={previewImageUrl} onClose={() => setPreviewImageUrl(null)} />
    </div>
  );
}

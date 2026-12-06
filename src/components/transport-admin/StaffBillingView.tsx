"use client";

import React, { useEffect, useState } from "react";
import { store } from "@/lib/client-store";
import { formatCurrency } from "@/lib/utils";
import { Campus, TransitZone, Stop } from "@/lib/types";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { CheckCircle2, Clock, X } from "lucide-react";
import { Button, Field, PageHeader, Segmented, Sheet, Stat, Textarea, useConfirm, useToast } from "@/components/ui";
import { BillingApprovals, money } from "./billing/BillingApprovals";
import { BillingLedger } from "./billing/BillingLedger";
import { BillingZones } from "./billing/BillingZones";
import { ZoneFormSheet } from "./billing/ZoneFormSheet";

interface StaffBillingViewProps {
  initialSubmissions: any[];
  initialPayments: any[];
  user: any;
}

export function StaffBillingView({
  initialSubmissions,
  initialPayments,
  user,
}: StaffBillingViewProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [payments, setPayments] = useState(initialPayments?.length ? initialPayments : store.getPayments());
  const [plans, setPlans] = useState(store.getPlans());
  const [activeTab, setActiveTab] = useState<"APPROVALS" | "LEDGER" | "ZONES">("APPROVALS");

  // Submissions State
  const [submissions, setSubmissions] = useState<any[]>(initialSubmissions || []);
  const [isLoadingSubmissions, setIsLoadingSubmissions] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [rejectModalId, setRejectModalId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");

  // Campus & Transit Zones State
  const [campuses, setCampuses] = useState<Campus[]>(() => store.getCampuses());
  const [stops, setStops] = useState<Stop[]>(() => store.getStops());
  const [transitZones, setTransitZones] = useState<TransitZone[]>(() => store.getTransitZones(undefined, true));
  const [selectedCampusId, setSelectedCampusId] = useState<string>(() => store.getPrimaryCampus()?.id || store.getCampuses()[0]?.id || "");

  // Zone Modal & CRUD State
  const [zoneModalOpen, setZoneModalOpen] = useState(false);
  const [editingZone, setEditingZone] = useState<TransitZone | null>(null);
  const [zoneForm, setZoneForm] = useState({
    code: "ZONE_A",
    name: "",
    semesterFee: 12000,
    installmentsAllowed: 3,
    corridorDescription: "",
    isActive: true,
    assignedStopIds: [] as string[],
  });
  const [stopFilterSearch, setStopFilterSearch] = useState("");
  const [isSavingZone, setIsSavingZone] = useState(false);

  const fetchSubmissions = () => {
    setIsLoadingSubmissions(true);
    fetch("/api/payments/approvals")
      .then((res) => res.json())
      .then((data) => {
        setIsLoadingSubmissions(false);
        if (data.success && data.submissions) {
          setSubmissions(data.submissions);
        }
      })
      .catch((err) => {
        console.error("Failed to fetch payment approvals:", err);
        setIsLoadingSubmissions(false);
      });
  };

  useEffect(() => {
    const unsub = store.subscribe(() => {
      setPayments(store.getPayments());
      setPlans(store.getPlans());
      setCampuses(store.getCampuses());
      setStops(store.getStops());
      setTransitZones(store.getTransitZones(undefined, true));
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!selectedCampusId && campuses.length > 0) {
      setSelectedCampusId(store.getPrimaryCampus()?.id || campuses[0]?.id || "");
    }
  }, [campuses, selectedCampusId]);

  const pendingCount = submissions.filter((s) => s.status === "PENDING_APPROVAL").length;
  const approvedCount = submissions.filter((s) => s.status === "APPROVED").length;
  
  // Calculate revenue from both old payments table and new payment_submissions table (Razorpay)
  const legacyRevenue = payments.reduce((acc: number, p: any) => acc + (p.status === "PAID" ? p.amount : 0), 0);
  const submissionsRevenue = submissions.reduce((acc: number, s: any) => acc + (s.status === "APPROVED" ? Number(s.amount) || 0 : 0), 0);
  const totalRevenue = legacyRevenue + submissionsRevenue;

  const handleApprove = async (submissionId: string) => {
    setActionLoadingId(submissionId);
    const reviewerName = user?.fullName || store.getCurrentUser()?.fullName || "Transport Admin";
    try {
      const res = await fetch("/api/payments/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId,
          action: "APPROVE",
          reviewedBy: reviewerName,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast("Payment approved. The student's pass is now active.", { tone: "success" });
        fetchSubmissions();
        store.syncFromSupabase();
      } else {
        toast(data.error || "Approval failed.", { tone: "error" });
      }
    } catch (err: any) {
      toast("Could not approve the payment: " + err.message, { tone: "error" });
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleReject = async () => {
    if (!rejectModalId) return;
    setActionLoadingId(rejectModalId);
    const reviewerName = user?.fullName || store.getCurrentUser()?.fullName || "Transport Admin";
    try {
      const res = await fetch("/api/payments/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId: rejectModalId,
          action: "REJECT",
          rejectionReason: rejectionReason.trim() || "Transaction ID / Screenshot could not be verified.",
          reviewedBy: reviewerName,
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast("Payment rejected.", { tone: "success" });
        setRejectModalId(null);
        setRejectionReason("");
        fetchSubmissions();
        store.syncFromSupabase();
      } else {
        toast(data.error || "Rejection failed.", { tone: "error" });
      }
    } catch (err: any) {
      toast("Could not reject the payment: " + err.message, { tone: "error" });
    } finally {
      setActionLoadingId(null);
    }
  };

  // Active Campus Context for Zones
  const currentCampus = campuses.find((c) => c.id === selectedCampusId) || campuses[0];
  const campusZones = transitZones.filter((z) => z.campusId === selectedCampusId);
  const campusStops = stops.filter((s) => s.campusId === selectedCampusId);

  // Open Create Modal
  const handleOpenCreateZone = () => {
    setEditingZone(null);
    const nextCodeLetter = String.fromCharCode(65 + (campusZones.length % 26));
    setZoneForm({
      code: `ZONE_${nextCodeLetter}`,
      name: `Zone ${nextCodeLetter}: Corridor`,
      semesterFee: 12000,
      installmentsAllowed: 3,
      corridorDescription: "",
      isActive: true,
      assignedStopIds: [],
    });
    setStopFilterSearch("");
    setZoneModalOpen(true);
  };

  // Open Edit Modal
  const handleOpenEditZone = (zone: TransitZone) => {
    setEditingZone(zone);
    const currentAssigned = campusStops
      .filter((s) => s.zoneCode === zone.code)
      .map((s) => s.id);
    setZoneForm({
      code: zone.code,
      name: zone.name,
      semesterFee: zone.semesterFee,
      installmentsAllowed: zone.installmentsAllowed,
      corridorDescription: zone.corridorDescription,
      isActive: zone.isActive !== false,
      assignedStopIds: currentAssigned,
    });
    setStopFilterSearch("");
    setZoneModalOpen(true);
  };

  // Toggle stop inclusion in zone
  const handleToggleStop = (stopId: string) => {
    setZoneForm((prev) => {
      const isChecked = prev.assignedStopIds.includes(stopId);
      const updated = isChecked
        ? prev.assignedStopIds.filter((id) => id !== stopId)
        : [...prev.assignedStopIds, stopId];

      const autoDescription = campusStops
        .filter((s) => updated.includes(s.id))
        .map((s) => s.name)
        .join(", ");

      return {
        ...prev,
        assignedStopIds: updated,
        corridorDescription: autoDescription || prev.corridorDescription,
      };
    });
  };

  // Select all or deselect all campus stops
  const handleSelectAllStops = (select: boolean) => {
    const updated = select ? campusStops.map((s) => s.id) : [];
    const autoDescription = select ? campusStops.map((s) => s.name).join(", ") : "";
    setZoneForm((prev) => ({
      ...prev,
      assignedStopIds: updated,
      corridorDescription: autoDescription,
    }));
  };

  // Save Zone (Create or Update)
  const handleSaveZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCampusId) {
      toast("Choose a campus first.", { tone: "error" });
      return;
    }
    if (!zoneForm.code.trim() || !zoneForm.name.trim()) {
      toast("Zone code and zone name are required.", { tone: "error" });
      return;
    }
    setIsSavingZone(true);
    try {
      if (editingZone) {
        await store.updateTransitZone(editingZone.id || editingZone.code, {
          code: zoneForm.code.trim().toUpperCase(),
          name: zoneForm.name.trim(),
          semesterFee: Number(zoneForm.semesterFee) || 0,
          installmentsAllowed: Number(zoneForm.installmentsAllowed) || 3,
          corridorDescription: zoneForm.corridorDescription.trim(),
          isActive: zoneForm.isActive,
          campusId: selectedCampusId,
          assignedStopIds: zoneForm.assignedStopIds,
        });
        toast(`Zone ${zoneForm.code} saved with ${zoneForm.assignedStopIds.length} stops.`, { tone: "success" });
      } else {
        await store.createTransitZone({
          code: zoneForm.code.trim().toUpperCase(),
          name: zoneForm.name.trim(),
          semesterFee: Number(zoneForm.semesterFee) || 0,
          installmentsAllowed: Number(zoneForm.installmentsAllowed) || 3,
          corridorDescription: zoneForm.corridorDescription.trim(),
          isActive: zoneForm.isActive,
          campusId: selectedCampusId,
          assignedStopIds: zoneForm.assignedStopIds,
        });
        toast(`Zone ${zoneForm.code} created${currentCampus?.name ? ` for ${currentCampus.name}` : ""} with a fee of ₹${Number(zoneForm.semesterFee).toLocaleString("en-IN")}.`, { tone: "success" });
      }
      setZoneModalOpen(false);
      setEditingZone(null);
      await store.syncFromSupabase();
    } catch (err: any) {
      toast("Could not save the zone: " + err.message, { tone: "error" });
    } finally {
      setIsSavingZone(false);
    }
  };

  // Delete Zone
  const handleDeleteZone = async (deleteConfirmZone: TransitZone) => {
    const ok = await confirm({
      title: `Delete ${deleteConfirmZone.name} (${deleteConfirmZone.code})?`,
      message: `Stops in this zone${currentCampus?.name ? ` at ${currentCampus.name}` : ""} lose their zone. Passes already issued stay valid.`,
      confirmLabel: "Delete zone",
      destructive: true,
    });
    if (!ok) return;
    try {
      await store.deleteTransitZone(deleteConfirmZone.id || deleteConfirmZone.code);
      toast(`Zone ${deleteConfirmZone.code} deleted.`, { tone: "success" });
      await store.syncFromSupabase();
    } catch (err: any) {
      toast("Could not delete the zone: " + err.message, { tone: "error" });
    }
  };


  const approveWithConfirm = async (sub: any) => {
    const name = sub.student_name || sub.students?.full_name || "this student";
    const ok = await confirm({
      title: `Approve ${money(sub.amount)} from ${name}?`,
      message: `Reference ${sub.transaction_ref || sub.transaction_id || "not set"}. Their transport pass unlocks straight away.`,
      confirmLabel: "Approve payment",
    });
    if (ok) await handleApprove(sub.id);
  };

  const rejectingSub = rejectModalId ? submissions.find((s: any) => s.id === rejectModalId) : null;

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title="Fees and payments"
        description="Review student payments, see the fee ledger and set zone fees per campus."
      />

      <Segmented
        label="Billing sections"
        value={activeTab}
        onChange={setActiveTab}
        options={[
          { value: "APPROVALS", label: `To review (${pendingCount})` },
          { value: "LEDGER", label: "Ledger" },
          { value: "ZONES", label: `Zones and fees (${transitZones.length})` },
        ]}
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Stat
          label="Waiting for review"
          value={pendingCount}
          hint={<span className="inline-flex items-center gap-1"><Clock aria-hidden className="w-3 h-3" />Receipts to check</span>}
        />
        <Stat
          label="Approved"
          value={approvedCount}
          hint={<span className="inline-flex items-center gap-1"><CheckCircle2 aria-hidden className="w-3 h-3" />Passes unlocked</span>}
        />
        <Stat label="Approved revenue" value={formatCurrency(totalRevenue)} hint="All approved semester fees" />
      </div>

      {activeTab === "APPROVALS" && (
        <BillingApprovals
          submissions={submissions}
          pendingCount={pendingCount}
          isLoading={isLoadingSubmissions}
          actionLoadingId={actionLoadingId}
          onRefresh={fetchSubmissions}
          onPreview={setPreviewImageUrl}
          onApprove={approveWithConfirm}
          onReject={(sub) => {
            setRejectionReason("");
            setRejectModalId(sub.id);
          }}
        />
      )}

      {activeTab === "LEDGER" && <BillingLedger payments={payments} submissions={submissions} />}

      {activeTab === "ZONES" && (
        <BillingZones
          campuses={campuses}
          stops={stops}
          transitZones={transitZones}
          selectedCampusId={selectedCampusId}
          onSelectCampus={setSelectedCampusId}
          currentCampus={currentCampus}
          campusZones={campusZones}
          campusStops={campusStops}
          onCreate={handleOpenCreateZone}
          onEdit={handleOpenEditZone}
          onDelete={handleDeleteZone}
        />
      )}

      {/* Receipt preview */}
      <Sheet open={!!previewImageUrl} onClose={() => setPreviewImageUrl(null)} title="Payment receipt" className="sm:max-w-2xl">
        {previewImageUrl && (
          <div className="flex items-center justify-center">
            <img
              src={getSafePhotoUrl(previewImageUrl)}
              alt="Payment receipt uploaded by the student"
              className="rounded-xl object-contain max-h-[70dvh]"
            />
          </div>
        )}
      </Sheet>

      {/* Reject with a reason. The sheet is the confirmation step; its main button is destructive. */}
      <Sheet
        open={!!rejectModalId}
        onClose={() => setRejectModalId(null)}
        title="Reject payment"
        role="alertdialog"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setRejectModalId(null)}>Cancel</Button>
            <Button variant="danger" loading={actionLoadingId === rejectModalId} onClick={handleReject}>
              <X aria-hidden className="w-4 h-4" />
              Reject payment
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {rejectingSub && (
            <p className="text-sm text-muted-foreground">
              {money(rejectingSub.amount)} from{" "}
              <span className="font-medium text-foreground">
                {rejectingSub.student_name || rejectingSub.students?.full_name || "name not set"}
              </span>
              . The student sees this reason and can pay again.
            </p>
          )}
          <Field label="Reason" hint="For example: wrong bank reference, blurred screenshot or amount does not match.">
            <Textarea
              rows={3}
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              autoFocus
            />
          </Field>
        </div>
      </Sheet>

      <ZoneFormSheet
        open={zoneModalOpen}
        onClose={() => setZoneModalOpen(false)}
        isEditing={!!editingZone}
        zoneForm={zoneForm}
        setZoneForm={setZoneForm}
        currentCampus={currentCampus}
        campusStops={campusStops}
        stopFilterSearch={stopFilterSearch}
        setStopFilterSearch={setStopFilterSearch}
        onToggleStop={handleToggleStop}
        onSelectAll={handleSelectAllStops}
        onSubmit={handleSaveZone}
        isSaving={isSavingZone}
      />
    </div>
  );
}

"use client";

import React, { useEffect, useState } from "react";
import { store } from "@/lib/client-store";
import { formatCurrency } from "@/lib/utils";
import { Campus, TransitZone, Stop } from "@/lib/types";
import { AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import { Alert, Button, PageHeader, Segmented, Stat, useConfirm, useToast } from "@/components/ui";
import { BillingLedger, money } from "./billing/BillingLedger";
import { BillingZones } from "./billing/BillingZones";
import { BillingFares } from "./billing/BillingFares";
import { BillingWallet } from "./billing/BillingWallet";
import { ZoneFormSheet } from "./billing/ZoneFormSheet";
import { parseTripFareField, tripFareFieldFromPaise } from "@/lib/fares/zone-fare";
import { guideHref } from "@/lib/guides/guide-href";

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
  const [activeTab, setActiveTab] = useState<"LEDGER" | "ZONES" | "FARES" | "WALLET">("LEDGER");

  // Submissions State
  const [submissions, setSubmissions] = useState<any[]>(initialSubmissions || []);
  const [isLoadingSubmissions, setIsLoadingSubmissions] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  // Campus & Transit Zones State
  const [campuses, setCampuses] = useState<Campus[]>(() => store.getCampuses());
  const [stops, setStops] = useState<Stop[]>(() => store.getStops());
  const [transitZones, setTransitZones] = useState<TransitZone[]>(() => store.getTransitZones(undefined, true));
  const [selectedCampusId, setSelectedCampusId] = useState<string>(() => store.getDefaultCampus()?.id || store.getCampuses()[0]?.id || "");

  // Zone Modal & CRUD State
  const [zoneModalOpen, setZoneModalOpen] = useState(false);
  const [editingZone, setEditingZone] = useState<TransitZone | null>(null);
  const [zoneForm, setZoneForm] = useState({
    code: "ZONE_A",
    name: "",
    semesterFee: 0,
    perTripFareRupees: "",
    installmentsAllowed: 1,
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
      setSelectedCampusId(store.getDefaultCampus()?.id || campuses[0]?.id || "");
    }
  }, [campuses, selectedCampusId]);

  const approvedCount = submissions.filter((s) => s.status === "APPROVED").length;
  
  // Calculate revenue from both old payments table and new payment_submissions table (Razorpay)
  const legacyRevenue = payments.reduce((acc: number, p: any) => acc + (p.status === "PAID" ? p.amount : 0), 0);
  const submissionsRevenue = submissions.reduce((acc: number, s: any) => acc + (s.status === "APPROVED" ? Number(s.amount) || 0 : 0), 0);
  const totalRevenue = legacyRevenue + submissionsRevenue;

  // Payments Razorpay received that did not activate (webhook missed); the reconcile cron normally fixes these.
  const needsAttention = submissions.filter((s) => s.status !== "APPROVED" && s.status !== "REJECTED" && String(s.transaction_id || "").startsWith("pay_"));

  const recheck = async (sub: any) => {
    setActionLoadingId(sub.id);
    try {
      const res = await fetch("/api/payments/approvals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId: sub.id, action: "REVERIFY_RAZORPAY" }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.success) {
        toast(data.message || "Razorpay confirmed the payment.", { tone: "success" });
        fetchSubmissions();
        store.syncFromSupabase();
      } else {
        toast(data.error || "Could not check the payment.", { tone: "error" });
      }
    } catch {
      toast("No connection. Try again.", { tone: "error" });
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
      name: "",
      semesterFee: 0,
      perTripFareRupees: "",
      installmentsAllowed: 1,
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
      perTripFareRupees: tripFareFieldFromPaise(zone.perTripFarePaise),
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
    if (!(Number(zoneForm.semesterFee) > 0)) {
      toast("Enter the semester fee for this zone.", { tone: "error" });
      return;
    }
    const tripFare = parseTripFareField(zoneForm.perTripFareRupees);
    if (!tripFare.ok) {
      toast(tripFare.error, { tone: "error" });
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
          perTripFareRupees: tripFare.rupees,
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
          perTripFareRupees: tripFare.rupees,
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



  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title="Fees and payments"
        description="Payments and zone fees per campus."
        info={{ text: "Students pay by Razorpay and their pass turns on by itself.", href: guideHref("transport_admin") }}
      />

      <Segmented
        label="Billing sections"
        value={activeTab}
        onChange={setActiveTab}
        options={[
          { value: "LEDGER", label: "Ledger" },
          { value: "ZONES", label: `Zones and fees (${transitZones.length})` },
          { value: "FARES", label: "Fares and plans" },
          { value: "WALLET", label: "Wallet and refunds" },
        ]}
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Stat
          label="Needs attention"
          value={needsAttention.length}
          hint={<span className="inline-flex items-center gap-1"><AlertTriangle aria-hidden className="w-3 h-3" />Paid, pass not active</span>}
        />
        <Stat
          label="Paid"
          value={approvedCount}
          hint={<span className="inline-flex items-center gap-1"><CheckCircle2 aria-hidden className="w-3 h-3" />Razorpay payments</span>}
        />
        <Stat label="Collected" value={formatCurrency(totalRevenue)} hint="All semester fees paid" />
      </div>

      {activeTab === "LEDGER" && needsAttention.length > 0 && (
        <Alert tone="danger" title={`${needsAttention.length} paid ${needsAttention.length === 1 ? "payment has" : "payments have"} not activated a pass`}>
          <ul className="mt-2 space-y-2">
            {needsAttention.map((sub) => (
              <li key={sub.id} className="flex flex-col sm:flex-row sm:items-center gap-2 justify-between min-w-0">
                <span className="min-w-0 truncate">
                  {sub.student_name || "Name not set"} · {money(sub.amount)} · <span className="font-mono text-xs">{sub.transaction_id}</span>
                </span>
                <Button size="sm" variant="secondary" loading={actionLoadingId === sub.id} onClick={() => void recheck(sub)}>
                  <RefreshCw aria-hidden className="w-4 h-4" /> Check with Razorpay
                </Button>
              </li>
            ))}
          </ul>
        </Alert>
      )}

      {activeTab === "LEDGER" && <BillingLedger payments={payments} submissions={submissions} />}

      {activeTab === "FARES" && <BillingFares />}
      {activeTab === "WALLET" && <BillingWallet />}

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

"use client";

import React, { useState, useMemo } from "react";
import * as XLSX from "xlsx";
import { Download, Plus, RefreshCw, Search, X } from "lucide-react";
import type { MaintenanceRequest, Bus, MaintenanceRequestStatus } from "@/lib/types";
import { CustomDropdown } from "@/components/common/CustomDropdown";
import { Button, Card, IconButton, Input, PageHeader, Segmented, Stat, useConfirm, useToast } from "@/components/ui";
import { MaintenanceList, type LightboxImage } from "./MaintenanceList";
import { useAutoTour } from "@/components/tour/TourProvider";
import { ADMIN_MAINTENANCE_TOUR_ID, adminMaintenanceTourSteps } from "@/lib/tours/admin";
import { MaintenanceCompleteForm, MaintenanceEntryForm, MaintenancePhotoSheet } from "./MaintenanceForm";

export interface AdminMaintenanceProps {
  initialRequests?: MaintenanceRequest[];
  initialBuses?: Bus[];
}

const STATUS_WORD: Record<string, string> = {
  OPEN: "open",
  IN_PROGRESS: "in workshop",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
};

const STATUS_TABS = [
  { value: "ALL", label: "All" },
  { value: "OPEN", label: "Open" },
  { value: "IN_PROGRESS", label: "In workshop" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELLED", label: "Cancelled" },
];

/** Maintenance register (admin / workshop). List in MaintenanceList, sheets in MaintenanceForm. */
export default function AdminMaintenanceView({
  initialRequests = [],
  initialBuses = [],
}: AdminMaintenanceProps) {
  const toast = useToast();
  const confirm = useConfirm();
  useAutoTour(ADMIN_MAINTENANCE_TOUR_ID, adminMaintenanceTourSteps());
  const [requests, setRequests] = useState<MaintenanceRequest[]>(initialRequests);
  const [buses] = useState<Bus[]>(initialBuses);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [selectedBusFilter, setSelectedBusFilter] = useState<string>("ALL");
  const [loading, setLoading] = useState(false);

  const [isNewEntryOpen, setIsNewEntryOpen] = useState(false);
  const [completionRequest, setCompletionRequest] = useState<MaintenanceRequest | null>(null);
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  // Refresh requests from server API
  const refreshRequests = async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/maintenance/requests");
      const data = await res.json();
      if (data.success && Array.isArray(data.requests)) {
        setRequests(data.requests);
      }
    } catch (err) {
      console.error("Failed to refresh maintenance requests:", err);
    } finally {
      setLoading(false);
    }
  };

  // Filtered requests
  const filteredRequests = useMemo(() => {
    return requests.filter((req) => {
      const matchesSearch =
        searchTerm === "" ||
        req.vehicleNo.toLowerCase().includes(searchTerm.toLowerCase()) ||
        req.item.toLowerCase().includes(searchTerm.toLowerCase()) ||
        req.defectDescription.toLowerCase().includes(searchTerm.toLowerCase()) ||
        req.serialNo.toString().includes(searchTerm) ||
        req.requestedByName.toLowerCase().includes(searchTerm.toLowerCase());

      const matchesStatus = statusFilter === "ALL" || req.status === statusFilter;
      const matchesBus = selectedBusFilter === "ALL" || req.vehicleNo === selectedBusFilter;

      return matchesSearch && matchesStatus && matchesBus;
    });
  }, [requests, searchTerm, statusFilter, selectedBusFilter]);

  // Statistics
  const stats = useMemo(() => {
    const total = requests.length;
    const open = requests.filter((r) => r.status === "OPEN").length;
    const inProgress = requests.filter((r) => r.status === "IN_PROGRESS").length;
    const completed = requests.filter((r) => r.status === "COMPLETED").length;
    const totalSpend = requests
      .filter((r) => r.status === "COMPLETED")
      .reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
    return { total, open, inProgress, completed, totalSpend };
  }, [requests]);

  // Image Upload Handler
  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    onSuccess: (url: string) => void
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsUploadingImage(true);
    try {
      for (let i = 0; i < files.length; i++) {
        const formData = new FormData();
        formData.append("file", files[i]);

        const res = await fetch("/api/maintenance/upload", {
          method: "POST",
          body: formData,
        });

        const data = await res.json();
        if (data.success && data.url) {
          onSuccess(data.url);
        } else {
          toast(data.message || "Could not upload the photo.", { tone: "error" });
        }
      }
    } catch (err: any) {
      toast("Network error while uploading: " + err.message, { tone: "error" });
    } finally {
      setIsUploadingImage(false);
      e.target.value = "";
    }
  };

  // Submit new entry (form state lives in MaintenanceEntryForm)
  const submitEntry = async (body: Parameters<React.ComponentProps<typeof MaintenanceEntryForm>["onSubmitEntry"]>[0]) => {
    if (!body.vehicleNo || !body.item) {
      toast("Enter the vehicle number and the item.", { tone: "error" });
      return false;
    }
    try {
      const res = await fetch("/api/maintenance/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = await res.json();
      if (data.success) {
        toast("Entry added to the register.", { tone: "success" });
        setIsNewEntryOpen(false);
        await refreshRequests();
        return true;
      }
      toast(data.message || "Could not add the entry.", { tone: "error" });
      return false;
    } catch (err: any) {
      toast("Could not add the entry: " + err.message, { tone: "error" });
      return false;
    }
  };

  // Update Status
  const handleStatusChange = async (
    reqId: string,
    newStatus: MaintenanceRequestStatus,
    extraFields: Record<string, any> = {}
  ) => {
    try {
      const res = await fetch(`/api/maintenance/requests/${reqId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: newStatus,
          ...extraFields,
        }),
      });

      const data = await res.json();
      if (data.success) {
        toast(`Request marked ${STATUS_WORD[newStatus] ?? newStatus}.`, { tone: "success" });
        await refreshRequests();
      } else {
        toast(data.message || "Could not update the request.", { tone: "error" });
      }
    } catch (err: any) {
      toast("Could not update the request: " + err.message, { tone: "error" });
    }
  };

  // Submit completion (form state lives in MaintenanceCompleteForm)
  const submitCompletion = async (
    req: MaintenanceRequest,
    fields: { workDoneDescription: string; workDoneImageUrls: string[]; paymentReceiptUrl?: string; paymentTransactionId?: string }
  ) => {
    await handleStatusChange(req.id, "COMPLETED", fields);
    setCompletionRequest(null);
  };

  const cancelRequest = async (req: MaintenanceRequest) => {
    const ok = await confirm({
      title: `Cancel request #${req.serialNo}?`,
      message: `${req.item} for ${req.vehicleNo} will be marked cancelled.`,
      confirmLabel: "Cancel request",
      cancelLabel: "Keep",
      destructive: true,
    });
    if (ok) await handleStatusChange(req.id, "CANCELLED");
  };

  // Export to Excel
  const handleExportExcel = () => {
    if (filteredRequests.length === 0) {
      toast("No records to export.", { tone: "info" });
      return;
    }

    const rows = filteredRequests.map((r) => ({
      "S.No": r.serialNo,
      Date: r.date,
      "Vehicle No.": r.vehicleNo,
      "Item / Spare Part": r.item,
      Qty: r.quantity,
      "Rate (₹)": r.rate,
      "Total Amount (₹)": r.amount,
      Status: r.status,
      "Defect Description": r.defectDescription,
      "Reported By": r.requestedByName,
      "Work Done": r.workDoneDescription,
      "Payment Txn": r.paymentTransactionId || "N/A",
      Remarks: r.remarks,
      "Logged At": new Date(r.createdAt).toLocaleString(),
    }));

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Maintenance Register");
    XLSX.writeFile(
      workbook,
      `CampusFleet_Maintenance_Register_${new Date().toISOString().slice(0, 10)}.xlsx`
    );
    toast("Register exported to Excel.", { tone: "success" });
  };

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        title="Maintenance register"
        description="Repairs, spare parts, defect photos, approvals and bills."
        actions={
          <>
            <Button variant="secondary" onClick={handleExportExcel} title="Export the filtered records to Excel">
              <Download aria-hidden className="w-4 h-4" />
              Export
            </Button>
            <Button onClick={() => setIsNewEntryOpen(true)} data-tour="admin-maintenance-new">
              <Plus aria-hidden className="w-4 h-4" />
              New entry
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3" data-tour="admin-maintenance-stats">
        <Stat label="Entries" value={stats.total} />
        <Stat label="Open" value={stats.open} />
        <Stat label="In workshop" value={stats.inProgress} />
        <Stat label="Spent on completed" value={`₹${stats.totalSpend.toLocaleString("en-IN")}`} />
      </div>

      <Card className="space-y-3" data-tour="admin-maintenance-filters">
        <div className="flex flex-col md:flex-row md:items-end gap-3">
          <div className="relative w-full md:max-w-sm">
            <label htmlFor="maintenance-search" className="sr-only">Search the register</label>
            <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
            <Input
              id="maintenance-search"
              type="search"
              placeholder="Search bus, item or text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-10 pr-12"
            />
            {searchTerm && (
              <IconButton
                label="Clear search"
                icon={<X className="w-4 h-4" />}
                onClick={() => setSearchTerm("")}
                className="absolute right-0 top-0"
              />
            )}
          </div>
          <div className="flex items-center gap-2 md:ml-auto min-w-0">
            <div className="flex-1 md:w-56 min-w-0">
              <CustomDropdown
                aria-label="Filter by vehicle"
                value={selectedBusFilter}
                onChange={(val) => setSelectedBusFilter(val)}
                options={[
                  { value: "ALL", label: "All vehicles" },
                  ...buses.map((b) => ({
                    value: b.busNumber,
                    label: `${b.busNumber} ${b.model ? `(${b.model})` : ""}`,
                  })),
                ]}
              />
            </div>
            <IconButton
              variant="secondary"
              label={loading ? "Refreshing…" : "Refresh"}
              icon={<RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />}
              onClick={refreshRequests}
              disabled={loading}
            />
          </div>
        </div>
        <Segmented label="Filter by status" value={statusFilter} onChange={setStatusFilter} options={STATUS_TABS} />
      </Card>

      <Card className="p-0 sm:p-0 overflow-hidden" aria-busy={loading}>
        <MaintenanceList
          requests={filteredRequests}
          onApprove={(req) => handleStatusChange(req.id, "IN_PROGRESS")}
          onComplete={(req) => setCompletionRequest(req)}
          onCancel={cancelRequest}
          onPreview={setLightboxImage}
        />
      </Card>

      <MaintenanceEntryForm
        open={isNewEntryOpen}
        onClose={() => setIsNewEntryOpen(false)}
        buses={buses}
        onUpload={handleFileUpload}
        isUploading={isUploadingImage}
        onSubmitEntry={submitEntry}
      />
      <MaintenanceCompleteForm
        request={completionRequest}
        onClose={() => setCompletionRequest(null)}
        onUpload={handleFileUpload}
        isUploading={isUploadingImage}
        onSubmitCompletion={submitCompletion}
      />
      <MaintenancePhotoSheet image={lightboxImage} onClose={() => setLightboxImage(null)} />
    </div>
  );
}

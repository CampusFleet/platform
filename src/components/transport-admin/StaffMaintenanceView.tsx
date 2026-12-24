"use client";

import React, { useState, useEffect } from "react";
import { store } from "@/lib/client-store";
import { BusFront, Plus, RefreshCw, Search, Wrench } from "lucide-react";
import type { Bus, MaintenanceRequest } from "@/lib/types";
import { getSafePhotoUrl } from "@/lib/image-utils";
import { Badge, Button, Card, EmptyState, Field, IconButton, Input, PageHeader, Select, Skeleton, Stat, useToast } from "@/components/ui";
import { MaintenanceCreateSheet, MaintenanceLightbox, MaintenanceWorkSheet } from "./StaffMaintenanceSheets";

interface StaffMaintenanceViewProps {
  initialBuses?: Bus[];
  initialRequests?: MaintenanceRequest[];
}

export default function StaffMaintenanceView({
  initialBuses = [],
  initialRequests = [],
}: StaffMaintenanceViewProps) {
  const [buses] = useState<Bus[]>(() => (initialBuses.length > 0 ? initialBuses : store.getBuses()));
  const [maintenanceRequests, setMaintenanceRequests] = useState<MaintenanceRequest[]>(initialRequests);
  const [isLoading, setIsLoading] = useState(false);

  // Filters
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  // Create Defect Modal
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [vehicleNo, setVehicleNo] = useState("");
  const [busId, setBusId] = useState("");
  const [item, setItem] = useState("");
  const [quantity, setQuantity] = useState<number>(1);
  const [rate, setRate] = useState<number>(0);
  const [defectDesc, setDefectDesc] = useState("");
  const [defectImages, setDefectImages] = useState<string[]>([]);
  const [remarks, setRemarks] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  // Work Done Modal
  const [workModalRequest, setWorkModalRequest] = useState<MaintenanceRequest | null>(null);
  const [workDesc, setWorkDesc] = useState("");
  const [workImages, setWorkImages] = useState<string[]>([]);
  const [isWorkSubmitting, setIsWorkSubmitting] = useState(false);

  // Lightbox
  const [lightboxImg, setLightboxImg] = useState<{ url: string; title: string } | null>(null);
  const toast = useToast();
  const [hasLoaded, setHasLoaded] = useState(initialRequests.length > 0);

  const showToast = (msg: string, isError = false) => {
    toast(msg.replace(/^✓\s*/, ""), { tone: isError ? "error" : "success" });
  };

  const fetchMaintenanceRequests = async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/maintenance/requests");
      const data = await res.json();
      if (data.success && Array.isArray(data.requests)) {
        setMaintenanceRequests(data.requests);
      }
    } catch (err) {
      console.error("Failed to fetch maintenance requests for staff:", err);
    } finally {
      setIsLoading(false);
      setHasLoaded(true);
    }
  };

  useEffect(() => {
    fetchMaintenanceRequests();
  }, []);

  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    onSuccess: (url: string) => void
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsUploading(true);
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
          showToast(data.message || "Failed to upload image.", true);
        }
      }
    } catch (err: any) {
      showToast("Network error uploading image: " + err.message, true);
    } finally {
      setIsUploading(false);
      e.target.value = "";
    }
  };

  const handleCreateEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehicleNo || !item) {
      showToast("Please provide Vehicle No. and Item.", true);
      return;
    }

    setIsSubmitting(true);
    try {
      const amount = (quantity || 1) * (rate || 0);
      const res = await fetch("/api/maintenance/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vehicleNo,
          busId: busId || undefined,
          item,
          quantity,
          rate,
          amount,
          defectDescription: defectDesc,
          defectImageUrls: defectImages,
          remarks,
        }),
      });

      const data = await res.json();
      if (data.success) {
        setIsCreateModalOpen(false);
        setVehicleNo("");
        setBusId("");
        setItem("");
        setQuantity(1);
        setRate(0);
        setDefectDesc("");
        setRemarks("");
        setDefectImages([]);
        showToast("✓ Vehicle maintenance defect ticket logged!");
        await fetchMaintenanceRequests();
      } else {
        showToast(data.message || "Failed to create entry.", true);
      }
    } catch (err: any) {
      showToast("Error creating entry: " + err.message, true);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveWorkProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workModalRequest) return;

    setIsWorkSubmitting(true);
    try {
      const res = await fetch(`/api/maintenance/requests/${workModalRequest.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workDoneDescription: workDesc,
          workDoneImageUrls: workImages,
        }),
      });

      const data = await res.json();
      if (data.success) {
        setWorkModalRequest(null);
        setWorkDesc("");
        setWorkImages([]);
        showToast("✓ Workshop progress & photos recorded!");
        await fetchMaintenanceRequests();
      } else {
        showToast(data.message || "Failed to update work details.", true);
      }
    } catch (err: any) {
      showToast("Error saving work details: " + err.message, true);
    } finally {
      setIsWorkSubmitting(false);
    }
  };

  const filteredRequests = maintenanceRequests.filter((req) => {
    const matchesStatus = statusFilter === "ALL" || req.status === statusFilter;
    const matchesSearch =
      !searchTerm ||
      req.vehicleNo?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      req.item?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      req.defectDescription?.toLowerCase().includes(searchTerm.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  const openCount = maintenanceRequests.filter((r) => r.status === "OPEN").length;
  const inProgressCount = maintenanceRequests.filter((r) => r.status === "IN_PROGRESS").length;
  const completedCount = maintenanceRequests.filter((r) => r.status === "COMPLETED").length;

  const statusBadge = (status: string) =>
    status === "OPEN" ? (
      <Badge tone="red">Open</Badge>
    ) : status === "IN_PROGRESS" ? (
      <Badge tone="amber">In workshop</Badge>
    ) : status === "COMPLETED" ? (
      <Badge tone="green">Completed</Badge>
    ) : (
      <Badge>{status}</Badge>
    );

  const photoButtons = (urls: string[] | undefined, req: MaintenanceRequest, kind: "Defect photo" | "Repair photo") =>
    urls && urls.length > 0 ? (
      <div className="flex flex-wrap gap-1.5">
        {urls.map((url, i) => (
          <button
            key={i}
            type="button"
            onClick={() => setLightboxImg({ url, title: `${kind} ${i + 1}: ${req.vehicleNo}` })}
            aria-label={`View ${kind.toLowerCase()} ${i + 1} for ${req.vehicleNo}`}
            className="w-11 h-11 rounded-lg overflow-hidden border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={getSafePhotoUrl(url)} alt="" className="w-full h-full object-cover" />
          </button>
        ))}
      </div>
    ) : null;

  const openWork = (req: MaintenanceRequest) => {
    setWorkModalRequest(req);
    setWorkDesc(req.workDoneDescription || "");
    setWorkImages(req.workDoneImageUrls || []);
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <PageHeader
        title="Bus repairs"
        description="Report bus defects with photos and track workshop repairs."
        actions={
          <>
            <IconButton
              label="Refresh repairs"
              variant="secondary"
              icon={<RefreshCw className={isLoading ? "w-4 h-4 animate-spin" : "w-4 h-4"} />}
              onClick={fetchMaintenanceRequests}
              disabled={isLoading}
            />
            <Button onClick={() => setIsCreateModalOpen(true)}>
              <Plus aria-hidden className="w-4 h-4" />
              Report defect
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Open" value={openCount} hint="Waiting for the workshop" />
        <Stat label="In workshop" value={inProgressCount} hint="Being repaired" />
        <Stat label="Completed" value={completedCount} hint="Cleared for trips" />
        <Stat label="Total logged" value={maintenanceRequests.length} hint="All time" />
      </div>

      <Card className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <Field label="Search repairs" className="w-full sm:max-w-sm">
            <div className="relative">
              <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" autoComplete="off" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="Vehicle number, part, defect" className="pl-9" />
            </div>
          </Field>
          <Field label="Status" className="w-full sm:w-52">
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="ALL">All ({maintenanceRequests.length})</option>
              <option value="OPEN">Open ({openCount})</option>
              <option value="IN_PROGRESS">In workshop ({inProgressCount})</option>
              <option value="COMPLETED">Completed ({completedCount})</option>
            </Select>
          </Field>
        </div>

        {!hasLoaded && isLoading ? (
          <div className="space-y-2" aria-busy="true">
            <span role="status" className="sr-only">
              Loading repairs…
            </span>
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </div>
        ) : filteredRequests.length === 0 ? (
          <EmptyState
            icon={<Wrench className="w-6 h-6" />}
            title={maintenanceRequests.length === 0 ? "No repairs logged" : "No repairs match"}
            action={
              <Button variant="secondary" onClick={() => setIsCreateModalOpen(true)}>
                Report defect
              </Button>
            }
          >
            {maintenanceRequests.length === 0 ? "Report a defect when a bus needs repair." : "Change the search or status filter."}
          </EmptyState>
        ) : (
          <>
            <ul className="sm:hidden space-y-3">
              {filteredRequests.map((req, idx) => (
                <li key={req.id} className="rounded-xl border border-border p-3 space-y-3 min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                        <BusFront aria-hidden className="w-4 h-4 text-primary" />
                        <span className="truncate">{req.vehicleNo}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        #{req.serialNo || idx + 1} · {req.date ? new Date(req.date).toLocaleDateString() : "—"}
                      </p>
                    </div>
                    {statusBadge(req.status)}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground break-words">{req.item}</p>
                    <p className="text-xs text-muted-foreground break-words">{req.defectDescription || "No notes"}</p>
                  </div>
                  {photoButtons(req.defectImageUrls, req, "Defect photo")}
                  <div className="text-xs">
                    <p className="text-muted-foreground">Work done</p>
                    <p className="text-foreground break-words">{req.workDoneDescription || "Not recorded yet"}</p>
                    {photoButtons(req.workDoneImageUrls, req, "Repair photo")}
                  </div>
                  <Button variant="secondary" block onClick={() => openWork(req)}>
                    Add work proof
                  </Button>
                </li>
              ))}
            </ul>

            <div className="hidden sm:block overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm text-left">
                <thead className="bg-subtle text-xs text-muted-foreground border-b border-border">
                  <tr>
                    <th scope="col" className="p-3 font-medium">No.</th>
                    <th scope="col" className="p-3 font-medium">Vehicle</th>
                    <th scope="col" className="p-3 font-medium">Item / defect</th>
                    <th scope="col" className="p-3 font-medium">Photos</th>
                    <th scope="col" className="p-3 font-medium">Status</th>
                    <th scope="col" className="p-3 font-medium">Work done</th>
                    <th scope="col" className="p-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredRequests.map((req, idx) => (
                    <tr key={req.id} className="hover:bg-subtle/60 transition-colors align-top">
                      <td className="p-3 font-mono text-muted-foreground">#{req.serialNo || idx + 1}</td>
                      <td className="p-3">
                        <div className="font-semibold text-foreground">{req.vehicleNo}</div>
                        <div className="text-xs text-muted-foreground">{req.date ? new Date(req.date).toLocaleDateString() : "—"}</div>
                      </td>
                      <td className="p-3 max-w-xs">
                        <div className="font-medium text-foreground truncate">{req.item}</div>
                        <div className="text-xs text-muted-foreground truncate">{req.defectDescription || "No notes"}</div>
                      </td>
                      <td className="p-3">{photoButtons(req.defectImageUrls, req, "Defect photo") || <span className="text-xs text-muted-foreground">None</span>}</td>
                      <td className="p-3">{statusBadge(req.status)}</td>
                      <td className="p-3 max-w-xs">
                        <div className="text-xs text-foreground truncate">{req.workDoneDescription || <span className="text-muted-foreground">Not recorded yet</span>}</div>
                        <div className="mt-1">{photoButtons(req.workDoneImageUrls, req, "Repair photo")}</div>
                      </td>
                      <td className="p-3 text-right">
                        <Button size="sm" variant="secondary" onClick={() => openWork(req)}>
                          Add work proof
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      <MaintenanceCreateSheet
        open={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onSubmit={handleCreateEntry}
        buses={buses}
        busId={busId}
        onBusChange={(val) => {
          setBusId(val);
          const b = buses.find((item) => item.id === Number(val));
          if (b) setVehicleNo(String(b.busNumber));
        }}
        vehicleNo={vehicleNo}
        setVehicleNo={setVehicleNo}
        item={item}
        setItem={setItem}
        defectDesc={defectDesc}
        setDefectDesc={setDefectDesc}
        defectImages={defectImages}
        isUploading={isUploading}
        onUpload={(e) => handleFileUpload(e, (url) => setDefectImages((p) => [...p, url]))}
        isSubmitting={isSubmitting}
      />

      <MaintenanceWorkSheet
        open={workModalRequest != null}
        onClose={() => setWorkModalRequest(null)}
        onSubmit={handleSaveWorkProof}
        workDesc={workDesc}
        setWorkDesc={setWorkDesc}
        workImages={workImages}
        isUploading={isUploading}
        onUpload={(e) => handleFileUpload(e, (url) => setWorkImages((p) => [...p, url]))}
        isSubmitting={isWorkSubmitting}
      />

      <MaintenanceLightbox image={lightboxImg} onClose={() => setLightboxImg(null)} />
    </div>
  );
}

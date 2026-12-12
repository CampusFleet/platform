"use client";

import React, { useState, useEffect, useMemo } from "react";
import { store } from "@/lib/client-store";
import { Campus, TransitZone, Stop } from "@/lib/types";
import { formatCurrency, formatDate } from "@/lib/utils";
import { Building2, Layers, MapPin, Pencil, Phone, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { Badge, Button, Card, EmptyState, IconButton, PageHeader, Segmented, Stat, cn, useConfirm, useToast } from "@/components/ui";
import { StaffCampusFormSheet, StaffZoneFormSheet } from "./StaffCampusForms";

interface StaffCampusesViewProps {
  initialCampuses?: Campus[];
  initialZones?: TransitZone[];
  initialStops?: Stop[];
  user?: any;
  /** owner (/owner/campuses): add, delete and make primary, no fee zones. admin (/admin/campuses): edit their campuses and fee zones. */
  mode?: "owner" | "admin";
}

export function StaffCampusesView({
  initialCampuses,
  initialZones,
  initialStops,
  user,
  mode = "admin",
}: StaffCampusesViewProps) {
  const isOwnerMode = mode === "owner";
  // Store Subscriptions
  const [campuses, setCampuses] = useState<Campus[]>(() => initialCampuses || store.getCampuses());
  const [transitZones, setTransitZones] = useState<TransitZone[]>(() => initialZones || store.getTransitZones(undefined, true));
  const [stops, setStops] = useState<Stop[]>(() => initialStops || store.getStops());

  // Active View Tabs
  const [activeSection, setActiveSection] = useState<"CAMPUSES" | "ZONES">("CAMPUSES");
  const [selectedCampusId, setSelectedCampusId] = useState<string>(() => {
    return initialCampuses?.find((c) => c.isPrimary)?.id || initialCampuses?.[0]?.id || store.getPrimaryCampus()?.id || "";
  });

  // Notification Toast
  const notify = useToast();
  const confirmDialog = useConfirm();
  // Kept so existing handlers read the same; results now go to the app toast.
  const setToast = (msg: string | null) => {
    if (msg) notify(msg.replace(/^✓\s*/, ""));
  };

  // Campus Modal State
  const [campusModalOpen, setCampusModalOpen] = useState(false);
  const [editingCampus, setEditingCampus] = useState<Campus | null>(null);
  const [campusForm, setCampusForm] = useState({
    name: "",
    code: "",
    address: "",
    landmark: "",
    city: "",
    latitude: 29.375015,
    longitude: 79.529479,
    geofenceRadiusMeters: 100,
    fleetCapacity: 50,
    parkingBays: 16,
    contactPhone: "",
    contactEmail: "",
    isPrimary: false,
    isActive: true,
  });
  const [isSavingCampus, setIsSavingCampus] = useState(false);
  const [deleteCampusConfirm, setDeleteCampusConfirm] = useState<Campus | null>(null);

  // Zone Modal State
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
  const [deleteConfirmZone, setDeleteConfirmZone] = useState<TransitZone | null>(null);

  // Sync with store
  useEffect(() => {
    const unsub = store.subscribe(() => {
      setCampuses(store.getCampuses());
      setTransitZones(store.getTransitZones(undefined, true));
      setStops(store.getStops());
    });
    return unsub;
  }, []);

  // Ensure selected campus is valid
  useEffect(() => {
    if (!selectedCampusId && campuses.length > 0) {
      setSelectedCampusId(campuses.find((c) => c.isPrimary)?.id || campuses[0].id);
    }
  }, [campuses, selectedCampusId]);

  const activeCampus = useMemo(() => {
    return campuses.find((c) => c.id === selectedCampusId) || campuses[0];
  }, [campuses, selectedCampusId]);

  const activeCampusZones = useMemo(() => {
    return transitZones.filter((z) => z.campusId === selectedCampusId);
  }, [transitZones, selectedCampusId]);

  const activeCampusStops = useMemo(() => {
    return stops.filter((s) => s.campusId === selectedCampusId);
  }, [stops, selectedCampusId]);

  // Campus CRUD Handlers
  const handleOpenCreateCampus = () => {
    setEditingCampus(null);
    setCampusForm({
      name: "",
      code: "",
      address: "",
      landmark: "",
      city: "",
      latitude: 29.375,
      longitude: 79.529,
      geofenceRadiusMeters: 100,
      fleetCapacity: 40,
      parkingBays: 15,
      contactPhone: "+91 ",
      contactEmail: "transport@university.ac.in",
      isPrimary: campuses.length === 0,
      isActive: true,
    });
    setCampusModalOpen(true);
  };

  const handleOpenEditCampus = (campus: Campus) => {
    setEditingCampus(campus);
    setCampusForm({
      name: campus.name,
      code: campus.code,
      address: campus.address || "",
      landmark: campus.landmark || "",
      city: campus.city || "",
      latitude: campus.latitude,
      longitude: campus.longitude,
      geofenceRadiusMeters: campus.geofenceRadiusMeters || 100,
      fleetCapacity: campus.fleetCapacity || 50,
      parkingBays: campus.parkingBays || 16,
      contactPhone: campus.contactPhone || "",
      contactEmail: campus.contactEmail || "",
      isPrimary: Boolean(campus.isPrimary),
      isActive: campus.isActive !== false,
    });
    setCampusModalOpen(true);
  };

  const handleSaveCampus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!campusForm.name.trim() || !campusForm.code.trim()) {
      notify("Campus name and code are required", { tone: "error" });
      return;
    }
    setIsSavingCampus(true);
    try {
      if (editingCampus) {
        await store.updateCampus(editingCampus.id, {
          name: campusForm.name.trim(),
          code: campusForm.code.trim().toUpperCase(),
          address: campusForm.address.trim(),
          landmark: campusForm.landmark.trim(),
          city: campusForm.city.trim(),
          latitude: Number(campusForm.latitude),
          longitude: Number(campusForm.longitude),
          geofenceRadiusMeters: Number(campusForm.geofenceRadiusMeters),
          fleetCapacity: Number(campusForm.fleetCapacity),
          parkingBays: Number(campusForm.parkingBays),
          contactPhone: campusForm.contactPhone.trim(),
          contactEmail: campusForm.contactEmail.trim(),
          isPrimary: campusForm.isPrimary,
          isActive: campusForm.isActive,
        });
        setToast(`✓ Campus ${campusForm.name} updated successfully.`);
      } else {
        const created = await store.createCampus({
          name: campusForm.name.trim(),
          code: campusForm.code.trim().toUpperCase(),
          address: campusForm.address.trim(),
          landmark: campusForm.landmark.trim(),
          city: campusForm.city.trim(),
          latitude: Number(campusForm.latitude),
          longitude: Number(campusForm.longitude),
          geofenceRadiusMeters: Number(campusForm.geofenceRadiusMeters),
          fleetCapacity: Number(campusForm.fleetCapacity),
          parkingBays: Number(campusForm.parkingBays),
          contactPhone: campusForm.contactPhone.trim(),
          contactEmail: campusForm.contactEmail.trim(),
          isPrimary: campusForm.isPrimary,
          isActive: campusForm.isActive,
        });
        setSelectedCampusId(created.id);
        setToast(`✓ New campus ${created.name} registered.`);
      }
      setCampusModalOpen(false);
      setEditingCampus(null);
      await store.syncFromSupabase();
    } catch (err: any) {
      notify("Could not save the campus: " + err.message, { tone: "error" });
    } finally {
      setIsSavingCampus(false);
    }
  };

  const handleSetPrimaryCampus = async (campusId: string) => {
    try {
      await store.setPrimaryCampus(campusId);
      setToast("✓ Primary operational campus updated.");
      await store.syncFromSupabase();
    } catch (err: any) {
      notify("Could not change the primary campus: " + err.message, { tone: "error" });
    }
  };

  const handleDeleteCampus = async (target?: Campus | null) => {
    const campusToDelete = target ?? deleteCampusConfirm;
    if (!campusToDelete) return;
    try {
      await store.deleteCampus(campusToDelete.id);
      setToast(`✓ Campus ${campusToDelete.name} removed.`);
      setDeleteCampusConfirm(null);
      await store.syncFromSupabase();
    } catch (err: any) {
      notify("Could not delete the campus: " + err.message, { tone: "error" });
    }
  };

  // Zone CRUD Handlers
  const handleOpenCreateZone = () => {
    setEditingZone(null);
    const nextCodeLetter = String.fromCharCode(65 + (activeCampusZones.length % 26));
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

  const handleOpenEditZone = (zone: TransitZone) => {
    setEditingZone(zone);
    const currentAssigned = activeCampusStops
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

  const handleToggleStop = (stopId: string) => {
    setZoneForm((prev) => {
      const isChecked = prev.assignedStopIds.includes(stopId);
      const updated = isChecked
        ? prev.assignedStopIds.filter((id) => id !== stopId)
        : [...prev.assignedStopIds, stopId];

      const autoDescription = activeCampusStops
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

  const handleSelectAllStops = (select: boolean) => {
    const updated = select ? activeCampusStops.map((s) => s.id) : [];
    const autoDescription = select ? activeCampusStops.map((s) => s.name).join(", ") : "";
    setZoneForm((prev) => ({
      ...prev,
      assignedStopIds: updated,
      corridorDescription: autoDescription,
    }));
  };

  const handleSaveZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCampusId) {
      notify("Choose a campus first", { tone: "error" });
      return;
    }
    if (!zoneForm.code.trim() || !zoneForm.name.trim()) {
      notify("Zone code and name are required", { tone: "error" });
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
        setToast(`✓ Zone ${zoneForm.code} updated and assigned ${zoneForm.assignedStopIds.length} stops.`);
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
        setToast(`✓ Zone ${zoneForm.code} created for ${activeCampus?.name || "Campus"} with fee ₹${Number(zoneForm.semesterFee).toLocaleString("en-IN")}.`);
      }
      setZoneModalOpen(false);
      setEditingZone(null);
      await store.syncFromSupabase();
    } catch (err: any) {
      notify("Could not save the zone: " + err.message, { tone: "error" });
    } finally {
      setIsSavingZone(false);
    }
  };

  const handleDeleteZone = async (target?: TransitZone | null) => {
    const zoneToDelete = target ?? deleteConfirmZone;
    if (!zoneToDelete) return;
    try {
      await store.deleteTransitZone(zoneToDelete.id || zoneToDelete.code);
      setToast(`✓ Zone ${zoneToDelete.code} deleted.`);
      setDeleteConfirmZone(null);
      await store.syncFromSupabase();
    } catch (err: any) {
      notify("Could not delete the zone: " + err.message, { tone: "error" });
    }
  };

  const requestDeleteCampus = async (campus: Campus) => {
    setDeleteCampusConfirm(campus);
    const ok = await confirmDialog({
      title: `Delete ${campus.name}?`,
      message: `${campus.name} (${campus.code}) will be removed.`,
      confirmLabel: "Delete campus",
      destructive: true,
    });
    if (ok) await handleDeleteCampus(campus);
    else setDeleteCampusConfirm(null);
  };

  const requestDeleteZone = async (zone: TransitZone) => {
    setDeleteConfirmZone(zone);
    const ok = await confirmDialog({
      title: `Delete zone ${zone.code}?`,
      message: `${zone.name} for ${activeCampus?.name || "this campus"} will be deleted. Stops in this zone will be unassigned.`,
      confirmLabel: "Delete zone",
      destructive: true,
    });
    if (ok) await handleDeleteZone(zone);
    else setDeleteConfirmZone(null);
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-16">
      <PageHeader
        title={isOwnerMode ? "Campuses" : "Campuses and fare zones"}
        description={
          isOwnerMode
            ? "Add and remove campuses and choose the primary one. Administrators edit their campuses' details and fee zones."
            : "Edit your campuses' details and depot bays, price fare zones and group stops. The owner adds new campuses."
        }
        actions={
          isOwnerMode ? (
            <Button onClick={handleOpenCreateCampus}>
              <Plus aria-hidden className="w-4 h-4" />
              Add campus
            </Button>
          ) : (
            <Button onClick={handleOpenCreateZone}>
              <Plus aria-hidden className="w-4 h-4" />
              New zone{activeCampus?.code ? ` for ${activeCampus.code}` : ""}
            </Button>
          )
        }
      />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Stat label="Campuses" value={campuses.length} hint={`Primary: ${campuses.find((c) => c.isPrimary)?.code || "None"}`} />
        <Stat label="Fare zones" value={transitZones.length} hint={`Across ${campuses.length} campuses`} />
        <Stat label="Stops" value={stops.length} hint={`${activeCampusStops.length} at ${activeCampus?.code || "selected campus"}`} />
        <Stat
          label="Depot bays"
          value={campuses.reduce((acc, c) => acc + (c.parkingBays || 0), 0)}
          hint={`${campuses.reduce((acc, c) => acc + (c.fleetCapacity || 0), 0)} max buses parked`}
        />
      </div>

      {!isOwnerMode && (
        <Segmented
          label="Section"
          value={activeSection}
          onChange={setActiveSection}
          options={[
            { value: "CAMPUSES", label: `Campuses (${campuses.length})` },
            { value: "ZONES", label: `Zones and stops (${activeCampusZones.length})` },
          ]}
        />
      )}

      {activeSection === "CAMPUSES" && (
        <>
          {campuses.length === 0 && (
            <Card>
              <EmptyState
                icon={<Building2 className="w-6 h-6" />}
                title="No campuses yet"
                action={
                  isOwnerMode ? (
                    <Button onClick={handleOpenCreateCampus}>
                      <Plus aria-hidden className="w-4 h-4" />
                      Add campus
                    </Button>
                  ) : undefined
                }
              >
                {isOwnerMode ? "Add your first campus." : "The owner has not given you a campus yet."}
              </EmptyState>
            </Card>
          )}
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {campuses.map((campus) => {
              const zoneCount = transitZones.filter((z) => z.campusId === campus.id).length;
              const stopCount = stops.filter((s) => s.campusId === campus.id).length;
              return (
                <li key={campus.id} className="min-w-0">
                  <Card className={cn("h-full flex flex-col justify-between gap-4", campus.isPrimary && "border-primary")}>
                    <div className="space-y-4 min-w-0">
                      <div className="flex items-start justify-between gap-3 min-w-0">
                        <div className="flex items-center gap-3 min-w-0">
                          <div aria-hidden className="w-11 h-11 rounded-xl bg-brand-50 dark:bg-brand-950/60 text-primary font-semibold text-xs flex items-center justify-center shrink-0">
                            {campus.code?.slice(0, 4) || "—"}
                          </div>
                          <div className="min-w-0">
                            <h2 className="text-base font-semibold text-foreground truncate">{campus.name}</h2>
                            <p className="text-xs text-muted-foreground truncate">
                              <span className="font-medium text-foreground">{campus.code}</span> · {campus.city || "City not set"}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <IconButton label={`Edit ${campus.name}`} icon={<Pencil className="w-4 h-4" />} onClick={() => handleOpenEditCampus(campus)} />
                          {isOwnerMode && !campus.isPrimary && campuses.length > 1 && (
                            <IconButton
                              label={`Delete ${campus.name}`}
                              icon={<Trash2 className="w-4 h-4" />}
                              className="text-danger hover:bg-danger-soft"
                              onClick={() => requestDeleteCampus(campus)}
                            />
                          )}
                        </div>
                      </div>

                      <div>
                        {campus.isPrimary ? (
                          <Badge tone="blue">
                            <ShieldCheck aria-hidden className="w-3.5 h-3.5" /> Primary campus
                          </Badge>
                        ) : isOwnerMode ? (
                          <Button size="sm" variant="secondary" className="h-11 sm:h-9" onClick={() => handleSetPrimaryCampus(campus.id)}>
                            Make primary
                          </Button>
                        ) : null}
                      </div>

                      <div className="p-3 rounded-xl bg-subtle text-sm space-y-0.5">
                        <p className="flex items-center gap-1.5 font-medium text-foreground">
                          <MapPin aria-hidden className="w-4 h-4 text-primary shrink-0" />
                          <span className="truncate">{campus.landmark || "Landmark not set"}</span>
                        </p>
                        <p className="text-xs text-muted-foreground pl-5">{campus.address || "Address not set"}</p>
                      </div>

                      <dl className="grid grid-cols-3 gap-2 text-center">
                        <div className="p-2 rounded-xl border border-border">
                          <dt className="text-xs text-muted-foreground">Depot bays</dt>
                          <dd className="text-base font-semibold tabular-nums text-foreground">{campus.parkingBays ?? "—"}</dd>
                        </div>
                        <div className="p-2 rounded-xl border border-border">
                          <dt className="text-xs text-muted-foreground">Fare zones</dt>
                          <dd className="text-base font-semibold tabular-nums text-foreground">{zoneCount}</dd>
                        </div>
                        <div className="p-2 rounded-xl border border-border">
                          <dt className="text-xs text-muted-foreground">Stops</dt>
                          <dd className="text-base font-semibold tabular-nums text-foreground">{stopCount}</dd>
                        </div>
                      </dl>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground pt-3 border-t border-border">
                        <span className="font-mono tabular-nums">
                          GPS {campus.latitude.toFixed(4)}, {campus.longitude.toFixed(4)} (±{campus.geofenceRadiusMeters || 100} m)
                        </span>
                        {campus.contactPhone && (
                          <span className="flex items-center gap-1">
                            <Phone aria-hidden className="w-3.5 h-3.5" />
                            {campus.contactPhone}
                          </span>
                        )}
                      </div>
                    </div>

                    <Button
                      variant="secondary"
                      block
                      onClick={() => {
                        setSelectedCampusId(campus.id);
                        setActiveSection("ZONES");
                      }}
                    >
                      <Layers aria-hidden className="w-4 h-4" />
                      Zones and stops ({zoneCount})
                    </Button>
                  </Card>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {!isOwnerMode && activeSection === "ZONES" && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-foreground">Campus</h2>
                <p className="text-xs text-muted-foreground">Choose a campus to set up its zones, stops and pass prices.</p>
              </div>
              <Button onClick={handleOpenCreateZone}>
                <Plus aria-hidden className="w-4 h-4" />
                Add zone{activeCampus?.code ? ` to ${activeCampus.code}` : ""}
              </Button>
            </div>
            <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-1 px-1 py-1" role="group" aria-label="Campus">
              {campuses.map((c) => {
                const isSelected = c.id === selectedCampusId;
                const zoneCount = transitZones.filter((z) => z.campusId === c.id).length;
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedCampusId(c.id)}
                    className={cn(
                      "shrink-0 h-10 px-3 rounded-xl text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      isSelected ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {c.name} · <span className="tabular-nums">{zoneCount}</span> zones
                  </button>
                );
              })}
            </div>
          </Card>

          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground">
              Fare zones for {activeCampus?.name || "this campus"} <span className="text-muted-foreground font-normal tabular-nums">({activeCampusZones.length})</span>
            </h2>
            <p className="text-sm text-muted-foreground">Students pay the semester fee of the zone of their boarding stop.</p>
          </div>

          {activeCampusZones.length === 0 ? (
            <Card>
              <EmptyState
                icon={<Layers className="w-6 h-6" />}
                title={`No zones for ${activeCampus?.name || "this campus"}`}
                action={
                  <Button onClick={handleOpenCreateZone}>
                    <Plus aria-hidden className="w-4 h-4" />
                    Create first zone
                  </Button>
                }
              >
                Each campus has its own zones and prices. Group stops into a first fare zone.
              </EmptyState>
            </Card>
          ) : (
            <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {activeCampusZones.map((zone) => {
                const assignedStops = activeCampusStops.filter((st) => st.zoneCode === zone.code);
                const active = zone.isActive !== false;
                return (
                  <li key={zone.id || zone.code} className="min-w-0">
                    <Card className="h-full flex flex-col justify-between gap-4">
                      <div className="space-y-3 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone="blue" className="font-mono">{zone.code}</Badge>
                            <Badge tone={active ? "green" : "neutral"}>{active ? "Active" : "Inactive"}</Badge>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <IconButton label={`Edit zone ${zone.code}`} icon={<Pencil className="w-4 h-4" />} onClick={() => handleOpenEditZone(zone)} />
                            <IconButton
                              label={`Delete zone ${zone.code}`}
                              icon={<Trash2 className="w-4 h-4" />}
                              className="text-danger hover:bg-danger-soft"
                              onClick={() => requestDeleteZone(zone)}
                            />
                          </div>
                        </div>

                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold text-foreground break-words">{zone.name}</h3>
                          <p className="text-xs text-muted-foreground flex items-center gap-1">
                            <Building2 aria-hidden className="w-3.5 h-3.5" />
                            {activeCampus?.name}
                          </p>
                        </div>

                        <div className="p-3 rounded-xl bg-subtle">
                          <p className="text-xs text-muted-foreground">Student pass price</p>
                          <p className="text-2xl font-bold tabular-nums text-foreground">
                            ₹{Number(zone.semesterFee).toLocaleString("en-IN")}
                            <span className="text-xs font-medium text-muted-foreground ml-1">/ semester</span>
                          </p>
                          <p className="text-xs text-muted-foreground">Up to {zone.installmentsAllowed || 3} installments</p>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-medium text-foreground flex items-center gap-1">
                              <MapPin aria-hidden className="w-3.5 h-3.5 text-primary" />
                              Stops ({assignedStops.length})
                            </p>
                            <Button size="sm" variant="ghost" className="h-11 sm:h-9 text-primary" onClick={() => handleOpenEditZone(zone)}>
                              Assign stops
                            </Button>
                          </div>
                          {assignedStops.length === 0 ? (
                            <p className="p-2.5 rounded-xl border border-dashed border-border text-xs text-muted-foreground text-center">No stops in this zone yet.</p>
                          ) : (
                            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-1">
                              {assignedStops.map((st) => (
                                <Badge key={st.id} className="max-w-full">
                                  <span className="truncate">{st.name}</span>
                                </Badge>
                              ))}
                            </div>
                          )}
                        </div>

                        {zone.corridorDescription && (
                          <p className="text-xs text-muted-foreground line-clamp-2">
                            <span className="font-medium text-foreground">Corridor:</span> {zone.corridorDescription}
                          </p>
                        )}
                      </div>

                      <div className="pt-3 border-t border-border flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="font-mono truncate">ID: {zone.id?.slice(0, 16) || zone.code}</span>
                        <span>{zone.updatedAt ? `Updated ${formatDate(zone.updatedAt)}` : ""}</span>
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <StaffCampusFormSheet
        open={campusModalOpen}
        editingCampus={editingCampus}
        campusForm={campusForm}
        setCampusForm={setCampusForm}
        isSaving={isSavingCampus}
        onSubmit={handleSaveCampus}
        onClose={() => setCampusModalOpen(false)}
      />

      <StaffZoneFormSheet
        open={zoneModalOpen}
        editingZone={editingZone}
        zoneForm={zoneForm}
        setZoneForm={setZoneForm}
        activeCampus={activeCampus}
        activeCampusStops={activeCampusStops}
        stopFilterSearch={stopFilterSearch}
        setStopFilterSearch={setStopFilterSearch}
        onToggleStop={handleToggleStop}
        onSelectAllStops={handleSelectAllStops}
        isSaving={isSavingZone}
        onSubmit={handleSaveZone}
        onClose={() => setZoneModalOpen(false)}
      />
    </div>
  );
}
export default StaffCampusesView;

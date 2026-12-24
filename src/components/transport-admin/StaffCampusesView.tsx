"use client";

import React, { useEffect, useState } from "react";
import { Building2, MapPin, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import { store } from "@/lib/client-store";
import type { Campus, Stop, TransitZone } from "@/lib/types";
import { Card, EmptyState, IconButton, PageHeader, Stat, Button, useConfirm, useToast } from "@/components/ui";
import { StaffCampusFormSheet } from "./StaffCampusForms";
import { guideHref } from "@/lib/guides/guide-href";

interface StaffCampusesViewProps {
  initialCampuses?: Campus[];
  initialZones?: TransitZone[];
  initialStops?: Stop[];
  user?: any;
  /** super_admin (/super-admin/campuses): add, edit and delete campuses. */
  mode?: "super_admin";
}

export function StaffCampusesView({
  initialCampuses,
  initialZones,
  initialStops,
}: StaffCampusesViewProps) {
  const [campuses, setCampuses] = useState<Campus[]>(() => initialCampuses || store.getCampuses());
  const [transitZones, setTransitZones] = useState<TransitZone[]>(() => initialZones || store.getTransitZones(undefined, true));
  const [stops, setStops] = useState<Stop[]>(() => initialStops || store.getStops());

  const notify = useToast();
  const confirmDialog = useConfirm();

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
    isActive: true,
  });
  const [isSavingCampus, setIsSavingCampus] = useState(false);

  useEffect(() => {
    const unsub = store.subscribe(() => {
      if (!store.isReady()) return;
      setCampuses(store.getCampuses());
      setTransitZones(store.getTransitZones(undefined, true));
      setStops(store.getStops());
    });
    return unsub;
  }, []);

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
      const payload = {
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
        isActive: campusForm.isActive,
      };
      if (editingCampus) {
        await store.updateCampus(editingCampus.id, payload);
        notify(`Campus ${campusForm.name} updated successfully.`);
      } else {
        const created = await store.createCampus(payload);
        notify(`New campus ${created.name} registered.`);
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

  const requestDeleteCampus = async (campus: Campus) => {
    const ok = await confirmDialog({
      title: `Delete ${campus.name}?`,
      message: `${campus.name} (${campus.code}) will be removed.`,
      confirmLabel: "Delete campus",
      destructive: true,
    });
    if (!ok) return;
    try {
      await store.deleteCampus(campus.id);
      notify(`Campus ${campus.name} removed.`);
      await store.syncFromSupabase();
    } catch (err: any) {
      notify("Could not delete the campus: " + err.message, { tone: "error" });
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-16">
      <PageHeader
        title="Campuses"
        description="Add, edit and remove campuses."
        info={{ text: "Administrators manage the fee zones for their own campus.", href: guideHref("super_admin") }}
        actions={
          <Button onClick={handleOpenCreateCampus}>
            <Plus aria-hidden className="w-4 h-4" />
            Add campus
          </Button>
        }
      />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Stat label="Campuses" value={campuses.length} />
        <Stat label="Fare zones" value={transitZones.length} hint={`Across ${campuses.length} campuses`} />
        <Stat label="Stops" value={stops.length} hint={`Across ${campuses.length} campuses`} />
        <Stat
          label="Depot bays"
          value={campuses.reduce((acc, c) => acc + (c.parkingBays || 0), 0)}
          hint={`${campuses.reduce((acc, c) => acc + (c.fleetCapacity || 0), 0)} max buses parked`}
        />
      </div>

      {campuses.length === 0 && (
        <Card>
          <EmptyState
            icon={<Building2 className="w-6 h-6" />}
            title="No campuses yet"
            action={
              <Button onClick={handleOpenCreateCampus}>
                <Plus aria-hidden className="w-4 h-4" />
                Add campus
              </Button>
            }
          >
            Add your first campus.
          </EmptyState>
        </Card>
      )}

      <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {campuses.map((campus) => {
          const zoneCount = transitZones.filter((z) => z.campusId === campus.id).length;
          const stopCount = stops.filter((s) => s.campusId === campus.id).length;
          return (
            <li key={campus.id} className="min-w-0">
              <Card className="h-full flex flex-col justify-between gap-4">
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
                      {campuses.length > 1 && (
                        <IconButton
                          label={`Delete ${campus.name}`}
                          icon={<Trash2 className="w-4 h-4" />}
                          className="text-danger hover:bg-danger-soft"
                          onClick={() => requestDeleteCampus(campus)}
                        />
                      )}
                    </div>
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
              </Card>
            </li>
          );
        })}
      </ul>

      <StaffCampusFormSheet
        open={campusModalOpen}
        editingCampus={editingCampus}
        campusForm={campusForm}
        setCampusForm={setCampusForm}
        isSaving={isSavingCampus}
        onSubmit={handleSaveCampus}
        onClose={() => setCampusModalOpen(false)}
      />
    </div>
  );
}

export default StaffCampusesView;

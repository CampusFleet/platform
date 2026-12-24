"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Building2, Layers, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { store } from "@/lib/client-store";
import type { Campus, Stop, TransitZone } from "@/lib/types";
import { formatDate } from "@/lib/utils";
import { Badge, Button, Card, EmptyState, IconButton, PageHeader, useConfirm, useToast } from "@/components/ui";
import { StaffZoneFormSheet, type ZoneFormState } from "@/components/transport-admin/StaffCampusForms";
import { parseTripFareField, tripFareFieldFromPaise, zoneFareText } from "@/lib/fares/zone-fare";
import { guideHref } from "@/lib/guides/guide-href";

interface AdminZonesViewProps {
  initialCampus: Campus | null;
  initialZones: TransitZone[];
  initialStops: Stop[];
}

const EMPTY_ZONE_FORM: ZoneFormState = {
  code: "ZONE_A",
  name: "",
  semesterFee: 0,
  perTripFareRupees: "",
  installmentsAllowed: 1,
  corridorDescription: "",
  isActive: true,
  assignedStopIds: [],
};

/** Single-campus fee zones screen for administrators (/admin/zones). */
export function AdminZonesView({ initialCampus, initialZones, initialStops }: AdminZonesViewProps) {
  const [campus, setCampus] = useState<Campus | null>(() => initialCampus || store.getCampuses()[0] || null);
  const [transitZones, setTransitZones] = useState<TransitZone[]>(() => initialZones);
  const [stops, setStops] = useState<Stop[]>(() => initialStops);

  const notify = useToast();
  const confirmDialog = useConfirm();

  const [zoneModalOpen, setZoneModalOpen] = useState(false);
  const [editingZone, setEditingZone] = useState<TransitZone | null>(null);
  const [zoneForm, setZoneForm] = useState<ZoneFormState>(EMPTY_ZONE_FORM);
  const [stopFilterSearch, setStopFilterSearch] = useState("");
  const [isSavingZone, setIsSavingZone] = useState(false);

  useEffect(() => {
    const unsub = store.subscribe(() => {
      if (!store.isReady()) return;
      setCampus(store.getCampuses()[0] || null);
      setTransitZones(store.getTransitZones(undefined, true));
      setStops(store.getStops());
    });
    return unsub;
  }, []);

  const campusZones = useMemo(() => {
    if (!campus) return [];
    return transitZones.filter((z) => z.campusId === campus.id);
  }, [transitZones, campus]);

  const campusStops = useMemo(() => {
    if (!campus) return [];
    return stops.filter((s) => s.campusId === campus.id);
  }, [stops, campus]);

  const handleOpenCreateZone = () => {
    setEditingZone(null);
    const usedCodes = new Set(campusZones.map((z) => z.code.toUpperCase()));
    const nextCodeLetter =
      Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i)).find((ch) => !usedCodes.has(`ZONE_${ch}`)) ??
      String.fromCharCode(65 + (campusZones.length % 26));
    setZoneForm({
      ...EMPTY_ZONE_FORM,
      code: `ZONE_${nextCodeLetter}`,
    });
    setStopFilterSearch("");
    setZoneModalOpen(true);
  };

  const handleOpenEditZone = (zone: TransitZone) => {
    setEditingZone(zone);
    const currentAssigned = campusStops.filter((s) => s.zoneCode === zone.code).map((s) => s.id);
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

  const handleSelectAllStops = (select: boolean) => {
    const updated = select ? campusStops.map((s) => s.id) : [];
    const autoDescription = select ? campusStops.map((s) => s.name).join(", ") : "";
    setZoneForm((prev) => ({
      ...prev,
      assignedStopIds: updated,
      corridorDescription: autoDescription,
    }));
  };

  const handleSaveZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!campus) {
      notify("No campus is assigned to your account yet", { tone: "error" });
      return;
    }
    if (!zoneForm.code.trim() || !zoneForm.name.trim()) {
      notify("Zone code and name are required", { tone: "error" });
      return;
    }
    if (!(Number(zoneForm.semesterFee) > 0)) {
      notify("Enter the semester fee for this zone", { tone: "error" });
      return;
    }
    const tripFare = parseTripFareField(zoneForm.perTripFareRupees);
    if (!tripFare.ok) {
      notify(tripFare.error, { tone: "error" });
      return;
    }
    setIsSavingZone(true);
    try {
      const payload = {
        code: zoneForm.code.trim().toUpperCase(),
        name: zoneForm.name.trim(),
        semesterFee: Number(zoneForm.semesterFee) || 0,
        installmentsAllowed: Number(zoneForm.installmentsAllowed) || 3,
        corridorDescription: zoneForm.corridorDescription.trim(),
        isActive: zoneForm.isActive,
        perTripFareRupees: tripFare.rupees,
        campusId: campus.id,
        assignedStopIds: zoneForm.assignedStopIds,
      };
      if (editingZone) {
        await store.updateTransitZone(editingZone.id || editingZone.code, payload);
        notify(`Zone ${payload.code} updated and assigned ${payload.assignedStopIds.length} stops.`);
      } else {
        await store.createTransitZone(payload);
        notify(`Zone ${payload.code} created for ${campus.name} with fee ₹${payload.semesterFee.toLocaleString("en-IN")}.`);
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

  const requestDeleteZone = async (zone: TransitZone) => {
    const ok = await confirmDialog({
      title: `Delete zone ${zone.code}?`,
      message: `${zone.name} for ${campus?.name || "this campus"} will be deleted. Stops in this zone will be unassigned.`,
      confirmLabel: "Delete zone",
      destructive: true,
    });
    if (!ok) return;
    try {
      await store.deleteTransitZone(zone.id || zone.code);
      notify(`Zone ${zone.code} deleted.`);
      await store.syncFromSupabase();
    } catch (err: any) {
      notify("Could not delete the zone: " + err.message, { tone: "error" });
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-16">
      <PageHeader
        title={
          campus ? (
            <>
              Fare zones for {campus.name}{" "}
              <span className="text-muted-foreground font-normal tabular-nums">({campusZones.length})</span>
            </>
          ) : (
            "Fare zones"
          )
        }
        description="Semester fees by boarding-stop zone."
        info={{ text: "Each student pays the semester fee of the zone their boarding stop is in.", href: guideHref("admin") }}
        actions={
          campus ? (
            <Button onClick={handleOpenCreateZone}>
              <Plus aria-hidden className="w-4 h-4" />
              New zone
            </Button>
          ) : undefined
        }
      />

      {!campus ? (
        <Card>
          <EmptyState icon={<Layers className="w-6 h-6" />} title="No campus assigned">
            You have no campus yet. Ask a super admin to assign your campus on Accounts.
          </EmptyState>
        </Card>
      ) : campusZones.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Layers className="w-6 h-6" />}
            title={`No zones for ${campus.name}`}
            action={
              <Button onClick={handleOpenCreateZone}>
                <Plus aria-hidden className="w-4 h-4" />
                Create first zone
              </Button>
            }
          >
            Group stops into a fare zone and set its semester pass price.
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {campusZones.map((zone) => {
            const assignedStops = campusStops.filter((st) => st.zoneCode === zone.code);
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
                      <h2 className="text-sm font-semibold text-foreground break-words">{zone.name}</h2>
                      <p className="text-xs text-muted-foreground flex items-center gap-1">
                        <Building2 aria-hidden className="w-3.5 h-3.5" />
                        {campus.name}
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-subtle">
                      <p className="text-xs text-muted-foreground">Student pass price</p>
                      <p className="text-2xl font-bold tabular-nums text-foreground">
                        ₹{Number(zone.semesterFee).toLocaleString("en-IN")}
                        <span className="text-xs font-medium text-muted-foreground ml-1">/ semester</span>
                      </p>
                      <p className="text-xs text-muted-foreground">Up to {zone.installmentsAllowed || 3} installments</p>
                      <div className="mt-2 pt-2 border-t border-border flex items-center justify-between gap-2 text-sm">
                        <span className="text-muted-foreground">Per-trip fare</span>
                        {zone.perTripFarePaise ? (
                          <span className="font-semibold tabular-nums text-foreground">{zoneFareText(zone.perTripFarePaise)}</span>
                        ) : (
                          <Badge>Not set</Badge>
                        )}
                      </div>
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

      <StaffZoneFormSheet
        open={zoneModalOpen}
        editingZone={editingZone}
        zoneForm={zoneForm}
        setZoneForm={setZoneForm}
        activeCampus={campus ?? undefined}
        activeCampusStops={campusStops}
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

export default AdminZonesView;

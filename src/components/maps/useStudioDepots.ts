"use client";

/**
 * Overnight depot (rest zone) state and handlers for TransitStudioMap, moved here unchanged when the
 * studio was split (REDESIGN_BRIEF item 11). Same API calls and state transitions as before.
 */
import React, { useEffect, useState, type MutableRefObject } from "react";
import type { StudioRestZoneAnchor, TransitStudioMapController } from "@/lib/maps/TransitStudioMapController";
import type { Campus } from "@/lib/types";
import { useConfirm, useToast } from "@/components/ui";
import { filterDepotsForCampus } from "@/lib/maps/corridor-stops";

export function useStudioDepots({
  campus,
  dynamicRestZones,
  controllerRef,
  selectedRestZone,
  setSelectedRestZone,
  enabled = true,
}: {
  campus: Campus;
  dynamicRestZones: StudioRestZoneAnchor[];
  controllerRef: MutableRefObject<TransitStudioMapController | null>;
  selectedRestZone: StudioRestZoneAnchor | null;
  setSelectedRestZone: React.Dispatch<React.SetStateAction<StudioRestZoneAnchor | null>>;
  enabled?: boolean;
}) {
  const toast = useToast();
  const confirm = useConfirm();

  // Campus-scoped overnight depots (Anchor 2). Never fall back to another campus's depot.
  const [depotList, setDepotList] = useState<StudioRestZoneAnchor[]>(() => filterDepotsForCampus(dynamicRestZones, campus.id));
  const [isDepotManagerOpen, setIsDepotManagerOpen] = useState(false);
  const [depotModalTab, setDepotModalTab] = useState<"LIST" | "FORM">("LIST");
  const [editingDepot, setEditingDepot] = useState<StudioRestZoneAnchor | null>(null);
  const [isSavingDepot, setIsSavingDepot] = useState(false);

  const [depotFormData, setDepotFormData] = useState({
    id: "",
    name: "",
    code: "",
    latitude: 0,
    longitude: 0,
    landmark: "",
    fleetCapacity: 0,
    operatingHours: "24/7 Fleet Staging",
    campusId: campus.id,
  });

  // Sync depotList strictly for the active campus whenever dynamicRestZones or campus changes.
  useEffect(() => {
    if (!enabled) {
      setDepotList([]);
      return;
    }
    setDepotList(filterDepotsForCampus(dynamicRestZones, campus.id));
  }, [dynamicRestZones, campus.id, enabled]);

  // Fetch latest depots strictly for this campus (never overwrites selectedRestZone to depots[0]).
  useEffect(() => {
    if (!enabled) return;
    const ac = new AbortController();
    fetch(`/api/rest-zones?campusId=${encodeURIComponent(campus.id)}`, { signal: ac.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success && Array.isArray(data.restZones)) {
          const scoped = filterDepotsForCampus(data.restZones as StudioRestZoneAnchor[], campus.id);
          setDepotList(scoped);
          setSelectedRestZone((prev) => (prev && scoped.some((d) => d.id === prev.id) ? prev : null));
        }
      })
      .catch((e) => {
        if (e?.name !== "AbortError") console.warn("Live DB rest-zones query:", e);
      });
    return () => ac.abort();
  }, [campus.id, enabled]);

  const handleOpenCreateDepot = () => {
    setEditingDepot(null);
    const center = controllerRef.current?.getCenter() || {
      lat: Number(campus.latitude) || 0,
      lng: Number(campus.longitude) || 0,
    };
    const nextNum = depotList.length + 1;
    setDepotFormData({
      id: "",
      name: "",
      code: `${(campus.code || "DEPOT").replace(/[^A-Za-z0-9]/g, "").slice(0, 8)}-D0${nextNum}`,
      latitude: center.lat,
      longitude: center.lng,
      landmark: "",
      fleetCapacity: 0,
      operatingHours: "24/7 Fleet Staging",
      campusId: campus.id,
    });
    setDepotModalTab("FORM");
  };

  const handleOpenEditDepot = (depot: StudioRestZoneAnchor) => {
    setEditingDepot(depot);
    setDepotFormData({
      id: depot.id,
      name: depot.name,
      code: depot.code,
      latitude: depot.latitude,
      longitude: depot.longitude,
      landmark: depot.landmark || "",
      fleetCapacity: depot.fleetCapacity || 0,
      operatingHours: (depot as any).operatingHours || "24/7 Fleet Staging",
      campusId: depot.campusId || campus.id,
    });
    setDepotModalTab("FORM");
  };

  const handleSaveDepot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!depotFormData.name.trim() || !depotFormData.code.trim()) {
      toast("Enter a depot name and code.", { tone: "error" });
      return;
    }

    setIsSavingDepot(true);
    try {
      if (editingDepot) {
        const res = await fetch("/api/rest-zones", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(depotFormData),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || data.message || "Failed to update depot.");

        const updated: StudioRestZoneAnchor = data.restZone;
        if (updated.campusId && updated.campusId !== campus.id) {
          setDepotList((prev) => prev.filter((d) => d.id !== updated.id));
          if (selectedRestZone?.id === updated.id) setSelectedRestZone(null);
        } else {
          setDepotList((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
          if (selectedRestZone?.id === updated.id) setSelectedRestZone(updated);
        }
      } else {
        const res = await fetch("/api/rest-zones", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(depotFormData),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || data.message || "Failed to create depot.");

        const created: StudioRestZoneAnchor = data.restZone;
        if (!created.campusId || created.campusId === campus.id) {
          setDepotList((prev) => [...prev, created]);
          setSelectedRestZone(created);
        }
      }

      setDepotModalTab("LIST");
      toast(editingDepot ? "Depot saved." : "Depot added.");
    } catch (err: any) {
      toast("Could not save the depot: " + (err?.message || "Unknown error"), { tone: "error" });
    } finally {
      setIsSavingDepot(false);
    }
  };

  const handleDeleteDepot = async (depot: StudioRestZoneAnchor) => {
    const ok = await confirm({
      title: `Delete ${depot.name}?`,
      message: "The depot is removed permanently.",
      confirmLabel: "Delete depot",
      destructive: true,
    });
    if (!ok) return;

    try {
      const res = await fetch(`/api/rest-zones?id=${encodeURIComponent(depot.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || "Failed to delete depot.");
      }

      const nextList = depotList.filter(d => d.id !== depot.id);
      setDepotList(nextList);
      if (selectedRestZone?.id === depot.id) {
        setSelectedRestZone(null);
      }
      toast("Depot deleted.");
    } catch (err: any) {
      toast("Could not delete the depot: " + (err?.message || "Unknown error"), { tone: "error" });
    }
  };

  return {
    depotList,
    setDepotList,
    isDepotManagerOpen,
    setIsDepotManagerOpen,
    depotModalTab,
    setDepotModalTab,
    editingDepot,
    isSavingDepot,
    depotFormData,
    setDepotFormData,
    handleOpenCreateDepot,
    handleOpenEditDepot,
    handleSaveDepot,
    handleDeleteDepot,
  };
}

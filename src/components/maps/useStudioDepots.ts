"use client";

/**
 * Overnight depot (rest zone) state and handlers for TransitStudioMap, moved here unchanged when the
 * studio was split (REDESIGN_BRIEF item 11). Same API calls and state transitions as before.
 */
import React, { useEffect, useState, type MutableRefObject } from "react";
import type { StudioRestZoneAnchor, TransitStudioMapController } from "@/lib/maps/TransitStudioMapController";
import type { Campus } from "@/lib/types";
import { useConfirm, useToast } from "@/components/ui";

export function useStudioDepots({
  campus,
  dynamicRestZones,
  controllerRef,
  selectedRestZone,
  setSelectedRestZone,
}: {
  campus: Campus;
  dynamicRestZones: StudioRestZoneAnchor[];
  controllerRef: MutableRefObject<TransitStudioMapController | null>;
  selectedRestZone: StudioRestZoneAnchor;
  setSelectedRestZone: React.Dispatch<React.SetStateAction<StudioRestZoneAnchor>>;
}) {
  const toast = useToast();
  const confirm = useConfirm();

  // Live Database Staging Depots State (Anchor 2)
  const [depotList, setDepotList] = useState<StudioRestZoneAnchor[]>(() => dynamicRestZones);
  const [isDepotManagerOpen, setIsDepotManagerOpen] = useState(false);
  const [depotModalTab, setDepotModalTab] = useState<"LIST" | "FORM">("LIST");
  const [editingDepot, setEditingDepot] = useState<StudioRestZoneAnchor | null>(null);
  const [isSavingDepot, setIsSavingDepot] = useState(false);

  const [depotFormData, setDepotFormData] = useState({
    id: "",
    name: "",
    code: "",
    latitude: 29.215248,
    longitude: 79.518641,
    landmark: "",
    fleetCapacity: 30,
    operatingHours: "24/7 Fleet Staging",
    campusId: campus.id,
  });

  // Sync depotList from dynamicRestZones
  useEffect(() => {
    if (dynamicRestZones.length > 0) {
      setDepotList(dynamicRestZones);
    }
  }, [dynamicRestZones]);

  // Fetch latest rest zones directly from database API on mount
  useEffect(() => {
    fetch("/api/rest-zones")
      .then(res => res.json())
      .then(data => {
        if (data.success && Array.isArray(data.restZones) && data.restZones.length > 0) {
          setDepotList(data.restZones);
          if (!data.restZones.some((d: any) => d.id === selectedRestZone?.id)) {
            setSelectedRestZone(data.restZones[0]);
          }
        }
      })
      .catch(e => console.warn("Live DB rest-zones query:", e));
  }, [campus.id]);

  const handleOpenCreateDepot = () => {
    setEditingDepot(null);
    const center = controllerRef.current?.getCenter() || {
      lat: campus.latitude - 0.02,
      lng: campus.longitude - 0.02,
    };
    const nextNum = depotList.length + 1;
    setDepotFormData({
      id: "",
      name: "",
      code: `DEPOT-0${nextNum}`,
      latitude: center.lat,
      longitude: center.lng,
      landmark: "Fleet Staging & Maintenance Yard",
      fleetCapacity: 30,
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
      fleetCapacity: depot.fleetCapacity || 25,
      operatingHours: (depot as any).operatingHours || "24/7 Fleet Staging",
      campusId: (depot as any).campusId || campus.id,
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
        if (!res.ok) throw new Error(data.message || "Failed to update depot.");

        setDepotList(prev => prev.map(d => (d.id === data.restZone.id ? data.restZone : d)));
        if (selectedRestZone?.id === data.restZone.id) {
          setSelectedRestZone(data.restZone);
        }
      } else {
        const res = await fetch("/api/rest-zones", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(depotFormData),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Failed to create depot.");

        setDepotList(prev => [...prev, data.restZone]);
        setSelectedRestZone(data.restZone);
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
    if (depotList.length <= 1) {
      toast("Keep at least one depot: every corridor must end at one.", { tone: "error" });
      return;
    }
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
      if (selectedRestZone?.id === depot.id && nextList.length > 0) {
        setSelectedRestZone(nextList[0]);
      }
      toast("Depot deleted.");
    } catch (err: any) {
      toast("Could not delete the depot: " + (err?.message || "Unknown error"), { tone: "error" });
    }
  };

  // Sync selectedRestZone when dynamicRestZones update
  useEffect(() => {
    if (depotList.length > 0 && (!selectedRestZone || !depotList.some(d => d.id === selectedRestZone.id))) {
      setSelectedRestZone(depotList[0]);
    }
  }, [depotList]);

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

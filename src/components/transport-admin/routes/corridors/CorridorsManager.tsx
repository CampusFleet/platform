"use client";

import { RouteBuilderModal } from './RouteBuilderModal';
import { ArrowRight, LayoutGrid, Map as MapIcon, Truck, Eye } from 'lucide-react';
import { Badge, Button, Card, EmptyState, PageHeader, cn, useConfirm, useToast } from '@/components/ui';
import { AllocateBusModal } from './AllocateBusModal';
import { CorridorsCampusList } from './CorridorsCampusList';
import { useAutoTour } from "@/components/tour/TourProvider";
import { TA_CREATE_CORRIDOR_TOUR_ID, TA_ROUTES_TOUR_ID, taCreateCorridorTourSteps, taRoutesTourSteps } from "@/lib/tours/transport-admin";
import TransitStudioMap from "@/components/maps/TransitStudioMap";
import Link from "next/link";
import React, { useEffect, useState, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { store } from "@/lib/client-store";
import dynamic from "next/dynamic";
import { Route, Stop, Bus, Campus, Student } from "@/lib/types";
import { WhereIsMyBusFlowchart } from "@/components/transit/WhereIsMyBusFlowchart";

// Dynamic import for Leaflet map with no SSR
const CampusFleetMap = dynamic(() => import("@/components/maps/CampusFleetMap"), {
  ssr: false,
  loading: () => (
    <div role="status" className="w-full h-80 rounded-2xl bg-subtle flex items-center justify-center text-sm text-muted-foreground">
      Loading map…
    </div>
  ),
});

import {
  Route as RouteIcon,
  Plus,
  MapPin,
  Clock,
  Trash2,
  Edit3,
  BusFront,
  Check,
  Navigation,
  ArrowUpDown,
  Compass,
  ArrowUp,
  ArrowDown,
  X,
  Search,
  RotateCcw,
  Sparkles,
  GitCommit,
  GitBranch,
  GitMerge,
  Layers,
  ChevronRight,
  Info,
  Building2,
} from "lucide-react";

// Haversine geodesic distance in km
function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371; // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
    Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) *
    Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return parseFloat((R * c).toFixed(2));
}

import type { Trip } from "@/lib/types";

import { useRoutesContext } from "@/components/transport-admin/routes/RoutesContext";

export default function CorridorsManager({ mode = "view" }: { mode?: "view" | "create" }) {
  const { routes, stops, buses, trips, campuses, students = [], restZones = [], selectedRouteId, setSelectedRouteId, showToast } = useRoutesContext();
  const toast = useToast();
  const confirmDialog = useConfirm();
  const toastError = (msg: string) => toast(msg, { tone: "error" });

  // Strictly filter for authentic student commuters — exclude drivers, conductors, crew, teachers, staff, or test accounts
  const commuterStudents = useMemo(() => {
    return (students || []).filter(s => {
      const id = (s.id || "").toLowerCase();
      const name = (s.fullName || "").toLowerCase();
      const email = (s.email || "").toLowerCase();
      if (id.startsWith("stud-usr-cnd-") || id.startsWith("stud-usr-drv-") || id.startsWith("stud-user-teacher-")) return false;
      if (name.includes("(conductor") || name.includes("(driver") || name.includes("(bus ") || name.includes("tempo shuttle")) return false;
      if (name.startsWith("prof.") || name.startsWith("dr.")) return false;
      if (email.startsWith("conductor.") || email.startsWith("driver.")) return false;
      return true;
    });
  }, [students]);

  const searchParams = useSearchParams();
  const queryRouteId = searchParams?.get("routeId") || searchParams?.get("corridor") || "";

  // Selected Active Campus for Transit Studio (Fixed Anchor 1) sourced directly from database
  const [selectedCampusId, setSelectedCampusId] = useState<string>(() => {
    const primary = (campuses || []).find(c => c.isPrimary);
    return primary?.id || campuses?.[0]?.id || "";
  });

  // Sync route selection and its campus from URL query param (?routeId=...)
  useEffect(() => {
    if (queryRouteId && queryRouteId !== selectedRouteId) {
      setSelectedRouteId(queryRouteId);
      const targetRoute = routes.find(r => r.id === queryRouteId);
      if (targetRoute && (targetRoute.campusId || targetRoute.originCampusId)) {
        setSelectedCampusId(targetRoute.campusId || targetRoute.originCampusId!);
      }
    }
  }, [queryRouteId, routes]);

  // Keep selectedCampusId in sync with database campuses table
  useEffect(() => {
    if (!selectedCampusId && campuses && campuses.length > 0) {
      const primary = campuses.find(c => c.isPrimary);
      setSelectedCampusId(primary?.id || campuses[0].id);
    }
  }, [campuses, selectedCampusId]);

  // Dynamically resolved from campuses table in database - zero hardcoding
  const selectedCampus = useMemo(() => {
    if (!campuses || campuses.length === 0) return null;
    const match = campuses.find(c => c.id === selectedCampusId);
    if (match) return match;
    const primary = campuses.find(c => c.isPrimary);
    return primary || campuses[0] || null;
  }, [campuses, selectedCampusId]);
  // One tour per screen: the corridor list (view) and the builder (create).
  useAutoTour(TA_ROUTES_TOUR_ID, taRoutesTourSteps, mode === "view" && Boolean(selectedCampus));
  useAutoTour(TA_CREATE_CORRIDOR_TOUR_ID, taCreateCorridorTourSteps, mode === "create");

  // Handler for Deploy Corridor from Fullscreen Transit Studio
  const handleSaveCorridorFromStudio = async (data: {
    name: string;
    code: string;
    campusId: string;
    restZone: any;
    stops: any[];
    distanceKm: number;
    durationMins: number;
  }) => {
    try {
      const campus = campuses.find(c => c.id === data.campusId) || selectedCampus;
      if (!campus) {
        toastError("Add a campus before creating a corridor");
        return;
      }
      const campusTerminal = getTerminalStopForCampus(campus, stops);

      let restZoneStop = stops.find(s => s.code === data.restZone.code);
      if (!restZoneStop) {
        restZoneStop = {
          id: `stop-${data.restZone.id}`,
          name: data.restZone.name,
          code: data.restZone.code,
          latitude: data.restZone.latitude,
          longitude: data.restZone.longitude,
          landmark: data.restZone.landmark || "Fleet Depot Rest Area",
          geofenceRadiusMeters: 120,
          campusId: "",
          zoneCode: "ZONE_A",
        };
        await store.createStop(restZoneStop);
      }

      const totalStopsCount = data.stops.length + 2;
      const formattedStops = [
        {
          stopId: campusTerminal.id,
          stopOrder: 1,
          arrivalOffsetMinutes: 0,
          bufferTimeMinutes: 2,
          stop: campusTerminal,
        },
        ...data.stops.map((s, idx) => ({
          stopId: s.id,
          stopOrder: idx + 2,
          arrivalOffsetMinutes: Math.round(((idx + 1) / totalStopsCount) * data.durationMins),
          bufferTimeMinutes: s.dwellMinutes || 2,
          stop: {
            id: s.id,
            name: s.name,
            code: s.code,
            latitude: s.latitude,
            longitude: s.longitude,
            landmark: s.landmark || "",
            geofenceRadiusMeters: 80,
            campusId: "",
            zoneCode: s.zoneCode || "ZONE_A",
            isBusMergeStop: Boolean(s.isBusMergeStop),
          },
        })),
        {
          stopId: restZoneStop.id,
          stopOrder: totalStopsCount,
          arrivalOffsetMinutes: data.durationMins,
          bufferTimeMinutes: 5,
          stop: restZoneStop,
        },
      ];

      const newRoute = await store.createRoute({
        name: data.name,
        code: data.code,
        description: `Corridor connecting ${campus.name} and ${data.restZone.name}`,
        direction: "HOME_TO_CAMPUS",
        campusId: campus.id,
        color: "#2563EB",
        totalDistanceKm: data.distanceKm,
        estimatedDurationMins: data.durationMins,
        stops: formattedStops,
        isActive: true,
      });

      try {
        await fetch("/api/routes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(newRoute),
        });
      } catch (e) {
        console.warn("Failed to persist corridor to DB:", e);
      }

      toast(`Corridor "${data.name}" created`);
      setSelectedRouteId(newRoute.id);
    } catch (err: any) {
      toastError("Could not save the corridor: " + (err?.message || "Unknown error"));
    }
  };

  // Campus Location Modal States
  const [isCampusModalOpen, setIsCampusModalOpen] = useState(false);
  const [editingCampus, setEditingCampus] = useState<Campus | null>(null);
  const [campusLocationInputMode, setCampusLocationInputMode] = useState<"MAP_PIN" | "MANUAL">("MAP_PIN");
  const [isSavingCampusLocation, setIsSavingCampusLocation] = useState(false);
  const [campusLocationFormData, setCampusLocationFormData] = useState({
    name: "",
    code: "",
    address: "",
    landmark: "",
    latitude: 29.375015,
    longitude: 79.529479,
    geofenceRadiusMeters: 100,
    fleetCapacity: 50,
    parkingBays: 20,
    contactPhone: "",
    contactEmail: "",
    isPrimary: false,
    isActive: true,
  });
  const [selectedStopId, setSelectedStopId] = useState<string | undefined>(undefined);
  const [isOverrideActive, setIsOverrideActive] = useState(false);

  // Stop Modal States
  const [isAddStopModalOpen, setIsAddStopModalOpen] = useState(false);
  const [editingStop, setEditingStop] = useState<Stop | null>(null);
  const [stopInputMode, setStopInputMode] = useState<"MAP_PIN" | "MANUAL">("MAP_PIN");
  const [stopFormData, setStopFormData] = useState({
    name: "",
    code: "",
    latitude: 0,
    longitude: 0,
    landmark: "",
    geofenceRadiusMeters: 80,
    isBusMergeStop: false,
  });

  // Central Campus Terminal Management States (100% Dynamic from PostgreSQL)
  const [isEditCampusModalOpen, setIsEditCampusModalOpen] = useState(false);
  const [campusInputMode, setCampusInputMode] = useState<"MAP_PIN" | "MANUAL">("MAP_PIN");
  const [isSavingCampus, setIsSavingCampus] = useState(false);
  const [designatedCampusId, setDesignatedCampusId] = useState<string>("");
  const [campusFormData, setCampusFormData] = useState<Stop | null>(null);

  // Flowchart Route Builder States
  const [isRouteBuilderOpen, setIsRouteBuilderOpen] = useState(false);
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [routeBuilderData, setRouteBuilderData] = useState<{
    name: string;
    code: string;
    description: string;
    direction: "HOME_TO_CAMPUS" | "CAMPUS_TO_HOME" | "CIRCULAR" | "CAMPUS_TO_CAMPUS";
    color: string;
    startStopId: string;
    endStopId: string;
    originCampusId?: string;
    destinationCampusId?: string;
    intermediateStopIds: string[];
  }>({
    name: "",
    code: "",
    description: "Main Academic Transit Corridor",
    direction: "HOME_TO_CAMPUS",
    color: "#2563EB",
    startStopId: "",
    endStopId: "",
    originCampusId: "",
    destinationCampusId: "",
    intermediateStopIds: [],
  });

  // Intermediate Stop Insert Popover
  const [insertingAtGapIndex, setInsertingAtGapIndex] = useState<number | null>(null);
  const [stopPickerSearch, setStopPickerSearch] = useState("");
  const [activePickerTarget, setActivePickerTarget] = useState<"START" | "END" | "INTERMEDIATE" | null>(null);

  // Allocate Bus Modal State
  const [isAllocateBusModalOpen, setIsAllocateBusModalOpen] = useState(false);
  const [selectedBusToAllocate, setSelectedBusToAllocate] = useState("");
  const [routeViewMode, setRouteViewMode] = useState<"FLOWCHART" | "MAP">("FLOWCHART");



  // -------------------------------------------------------------
  // CAMPUS LOCATION CRUD HANDLERS
  // -------------------------------------------------------------
  const handleOpenCreateCampusLocation = () => {
    setEditingCampus(null);
    setCampusLocationInputMode("MAP_PIN");
    const primaryCampus = campuses.find(c => c.isPrimary);
    setCampusLocationFormData({
      name: "",
      code: "",
      address: "",
      landmark: "",
      latitude: primaryCampus?.latitude || 29.375015,
      longitude: primaryCampus?.longitude || 79.529479,
      geofenceRadiusMeters: 100,
      fleetCapacity: 50,
      parkingBays: 20,
      contactPhone: "",
      contactEmail: "",
      isPrimary: campuses.length === 0,
      isActive: true,
    });
    setIsCampusModalOpen(true);
  };

  const handleOpenEditCampusLocation = (campus: Campus) => {
    setEditingCampus(campus);
    setCampusLocationInputMode("MAP_PIN");
    setCampusLocationFormData({
      name: campus.name,
      code: campus.code,
      address: campus.address || "",
      landmark: campus.landmark || "",
      latitude: campus.latitude,
      longitude: campus.longitude,
      geofenceRadiusMeters: campus.geofenceRadiusMeters || 100,
      fleetCapacity: campus.fleetCapacity || 50,
      parkingBays: campus.parkingBays || 20,
      contactPhone: campus.contactPhone || "",
      contactEmail: campus.contactEmail || "",
      isPrimary: Boolean(campus.isPrimary),
      isActive: campus.isActive !== false,
    });
    setIsCampusModalOpen(true);
  };

  const handleSaveCampusLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!campusLocationFormData.name.trim() || !campusLocationFormData.code.trim()) {
      toastError("Enter a campus name and code");
      return;
    }
    setIsSavingCampusLocation(true);
    try {
      if (editingCampus) {
        await store.updateCampus(editingCampus.id, campusLocationFormData);
      } else {
        await store.createCampus(campusLocationFormData);
      }
      setIsCampusModalOpen(false);
      setEditingCampus(null);
    } catch (err: any) {
      toastError("Could not save the campus: " + (err?.message || "Unknown error"));
    } finally {
      setIsSavingCampusLocation(false);
    }
  };

  const handleDeleteCampusLocation = async (campus: Campus) => {
    if (campuses.length <= 1) {
      toastError("You cannot delete the only campus");
      return;
    }
    const ok = await confirmDialog({ title: `Delete ${campus.name}?`, message: "This cannot be undone.", confirmLabel: "Delete campus", destructive: true });
    if (!ok) return;
    try {
      await store.deleteCampus(campus.id);
    } catch (err: any) {
      toastError("Could not delete the campus: " + (err?.message || "Unknown error"));
    }
  };

  const handleSetPrimaryCampus = async (campus: Campus) => {
    if (campus.isPrimary) return;
    const ok = await confirmDialog({ title: `Make ${campus.name} the primary campus?`, confirmLabel: "Make primary" });
    if (!ok) return;
    try {
      await store.setPrimaryCampus(campus.id);
    } catch (err: any) {
      toastError("Could not change the primary campus: " + (err?.message || "Unknown error"));
    }
  };

  const activeRoute = routes.find(r => r.id === selectedRouteId) || routes[0];

  // -------------------------------------------------------------
  // STOP MANAGEMENT
  // -------------------------------------------------------------
  // Dynamically resolved Campus Terminal directly from campuses master table
  const currentCampusStop = useMemo(() => {
    const primaryCampus = campuses.find(c => c.isPrimary) || campuses[0] || store.getPrimaryCampus();
    if (primaryCampus) {
      return {
        id: primaryCampus.id,
        name: primaryCampus.name,
        code: primaryCampus.code,
        latitude: primaryCampus.latitude,
        longitude: primaryCampus.longitude,
        landmark: primaryCampus.landmark || primaryCampus.address || `${primaryCampus.name} Hub`,
        geofenceRadiusMeters: primaryCampus.geofenceRadiusMeters || 150,
        campusId: primaryCampus.id,
        zoneCode: "ZONE_CAMPUS",
      };
    }
    return stops[0] || null;
  }, [stops, campuses]);

  const handleOpenCreateStop = () => {
    setEditingStop(null);
    setStopInputMode("MAP_PIN");
    // Suggest station code based on current count
    const nextCode = `ST-0${stops.length + 1}`;
    setStopFormData({
      name: "",
      code: nextCode,
      latitude: currentCampusStop?.latitude || stops[0]?.latitude || 0,
      longitude: currentCampusStop?.longitude || stops[0]?.longitude || 0,
      landmark: "",
      geofenceRadiusMeters: 80,
      isBusMergeStop: false,
    });
    setIsAddStopModalOpen(true);
  };

  // -------------------------------------------------------------
  // CENTRAL CAMPUS TERMINAL MANAGEMENT (DYNAMIC POSTGRESQL CRUD)
  // -------------------------------------------------------------
  const handleOpenEditCampus = (stopToEdit?: Stop | null) => {
    const target = stopToEdit || currentCampusStop;

    if (target) {
      setCampusFormData({
        id: target.id,
        name: target.name,
        code: target.code,
        latitude: target.latitude,
        longitude: target.longitude,
        landmark: target.landmark || "",
        geofenceRadiusMeters: target.geofenceRadiusMeters || 80,
        campus: target.campus || "",
        isBusMergeStop: target.isBusMergeStop,
        zoneCode: target.zoneCode,
      });
      setCampusInputMode("MAP_PIN");
      setIsEditCampusModalOpen(true);
    }
  };

  const handleSaveCampus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!campusFormData) return;
    if (!campusFormData.name.trim()) {
      toastError("Enter a campus terminal name");
      return;
    }
    setIsSavingCampus(true);
    try {
      const stopId = campusFormData.id;
      const payload = {
        id: stopId,
        name: campusFormData.name.trim(),
        code: campusFormData.code.trim().toUpperCase(),
        latitude: Number(campusFormData.latitude),
        longitude: Number(campusFormData.longitude),
        landmark: (campusFormData.landmark || "").trim(),
        geofenceRadiusMeters: Number(campusFormData.geofenceRadiusMeters),
        campus: (campusFormData.campus || "").trim(),
      };

      // 1. Update in local reactive store
      await store.updateStop(stopId, payload);

      // 2. Persist to API & Audit Log
      const res = await fetch("/api/campus", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to persist campus terminal to database.");
      }

      setDesignatedCampusId(stopId);
      setIsEditCampusModalOpen(false);
      setCampusFormData(null);
    } catch (err: any) {
      toastError("Could not save the campus terminal: " + (err?.message || "Unknown error"));
    } finally {
      setIsSavingCampus(false);
    }
  };

  const handleOpenEditStop = (st: Stop) => {
    setEditingStop(st);
    setStopInputMode("MAP_PIN");
    setStopFormData({
      name: st.name,
      code: st.code,
      latitude: st.latitude,
      longitude: st.longitude,
      landmark: st.landmark || "",
      geofenceRadiusMeters: st.geofenceRadiusMeters || 80,
      isBusMergeStop: Boolean(st.isBusMergeStop),
    });
    setIsAddStopModalOpen(true);
  };

  const handleSaveStop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stopFormData.name || !stopFormData.code) {
      toastError("Enter a stop name and code");
      return;
    }

    if (editingStop) {
      await store.updateStop(editingStop.id, stopFormData);
      try {
        await fetch(`/api/stops/${editingStop.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(stopFormData),
        });
      } catch (err) {
        console.warn(err);
      }
      setEditingStop(null);
    } else {
      const created = await store.createStop(stopFormData);
      try {
        await fetch("/api/stops", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...stopFormData, id: created.id }),
        });
      } catch (err) {
        console.warn(err);
      }
    }

    setIsAddStopModalOpen(false);
  };

  const handleToggleStopMerge = async (st: Stop) => {
    const nextState = !st.isBusMergeStop;
    await store.updateStop(st.id, { isBusMergeStop: nextState });
    try {
      await fetch(`/api/stops/${st.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isBusMergeStop: nextState }),
      });
    } catch (e) {
      console.error(e);
    }
  };

  const handleDeleteStop = async (stopId: string, stopName: string) => {
    const ok = await confirmDialog({
      title: `Delete stop "${stopName}"?`,
      message: "It will also be removed from every route that uses it.",
      confirmLabel: "Delete stop",
      destructive: true,
    });
    if (ok) {
      await store.deleteStop(stopId);
      toast(`Stop "${stopName}" deleted`);
    }
  };

  // -------------------------------------------------------------
  // Helper to dynamically get or create a terminal Stop representing a campus
  const getTerminalStopForCampus = (campus: Campus, currentStops: Stop[]): Stop => {
    const existing = currentStops.find(s => s.campusId === campus.id || s.code === campus.code);
    if (existing) return existing;
    return {
      id: `campus-stop-${campus.id}`,
      name: `${campus.name} Terminal`,
      code: campus.code,
      latitude: campus.latitude,
      longitude: campus.longitude,
      landmark: campus.landmark || campus.address || `${campus.name} Hub`,
      geofenceRadiusMeters: campus.geofenceRadiusMeters || 100,
      campusId: campus.id,
      zoneCode: "ZONE_B",
    };
  };

  // -------------------------------------------------------------
  // FLOWCHART ROUTE BUILDER
  // -------------------------------------------------------------
  const handleOpenCreateRoute = () => {
    setEditingRouteId(null);
    const primaryCampus = campuses.find(c => c.isPrimary) || campuses[0] || store.getPrimaryCampus();
    const defaultCampusId = primaryCampus?.id || "";
    const startStop = stops[0];
    const nextRouteNum = routes.length + 101;

    setRouteBuilderData({
      name: startStop && primaryCampus ? `${startStop.name} → ${primaryCampus.name} Corridor` : "New Academic Transit Corridor",
      code: `RT-${nextRouteNum}`,
      description: "University Transit Corridor with Multiple Stations",
      direction: "HOME_TO_CAMPUS",
      color: "#2563EB",
      startStopId: startStop?.id || "",
      endStopId: defaultCampusId,
      originCampusId: "",
      destinationCampusId: defaultCampusId,
      intermediateStopIds: [],
    });
    setInsertingAtGapIndex(null);
    setStopPickerSearch("");
    setActivePickerTarget(null);
    setIsRouteBuilderOpen(true);
  };

  const handleOpenEditRoute = (r: Route) => {
    setEditingRouteId(r.id);
    const startId = r.stops[0]?.stopId || "";
    const endId = r.stops.length > 1 ? r.stops[r.stops.length - 1]?.stopId : "";
    const intermediates = r.stops.slice(1, -1).map(s => s.stopId);

    const firstStopObj = r.stops[0]?.stop;
    const lastStopObj = r.stops[r.stops.length - 1]?.stop;

    const resolvedOriginCampusId = r.originCampusId || campuses.find(c => c.id === startId || firstStopObj?.campusId === c.id || firstStopObj?.code === c.code)?.id || (r.direction === "CAMPUS_TO_HOME" || r.direction === "CAMPUS_TO_CAMPUS" ? r.campusId : undefined);
    const resolvedDestCampusId = r.destinationCampusId || campuses.find(c => c.id === endId || lastStopObj?.campusId === c.id || lastStopObj?.code === c.code)?.id || (r.direction === "HOME_TO_CAMPUS" || r.direction === "CAMPUS_TO_CAMPUS" ? r.campusId : undefined);

    setRouteBuilderData({
      name: r.name,
      code: r.code,
      description: r.description,
      direction: r.direction,
      color: r.color || "#2563EB",
      startStopId: (r.direction === "CAMPUS_TO_HOME" || r.direction === "CAMPUS_TO_CAMPUS") ? (resolvedOriginCampusId || startId) : startId,
      endStopId: (r.direction === "HOME_TO_CAMPUS" || r.direction === "CAMPUS_TO_CAMPUS") ? (resolvedDestCampusId || endId) : endId,
      originCampusId: resolvedOriginCampusId,
      destinationCampusId: resolvedDestCampusId,
      intermediateStopIds: intermediates,
    });
    setInsertingAtGapIndex(null);
    setStopPickerSearch("");
    setActivePickerTarget(null);
    setIsRouteBuilderOpen(true);
  };

  // Build the complete ordered stop ID list in builder
  const builderOrderedStopIds = useMemo(() => {
    const list: string[] = [];
    if (routeBuilderData.startStopId) list.push(routeBuilderData.startStopId);
    list.push(...routeBuilderData.intermediateStopIds);
    if (routeBuilderData.endStopId && routeBuilderData.endStopId !== routeBuilderData.startStopId) {
      list.push(routeBuilderData.endStopId);
    }
    return list;
  }, [routeBuilderData]);

  // Stops objects corresponding to the builder sequence (including campus terminal nodes)
  const builderStops = useMemo(() => {
    const map = new Map(stops.map(s => [s.id, s]));
    campuses.forEach(c => {
      const cStop = getTerminalStopForCampus(c, stops);
      map.set(c.id, cStop);
      map.set(cStop.id, cStop);
    });
    return builderOrderedStopIds.map(id => map.get(id)).filter(Boolean) as Stop[];
  }, [builderOrderedStopIds, stops, campuses]);

  // Calculate cumulative distances and arrival offsets
  const builderMetrics = useMemo(() => {
    if (builderStops.length < 2) {
      return { totalDistanceKm: 0, estimatedDurationMins: 0, stopOffsets: [0] };
    }

    let totalDist = 0;
    const offsets: number[] = [0];

    for (let i = 1; i < builderStops.length; i++) {
      const prev = builderStops[i - 1];
      const curr = builderStops[i];
      const segmentKm = calculateDistanceKm(prev.latitude, prev.longitude, curr.latitude, curr.longitude);
      totalDist += segmentKm;
      // Formula: ~2.5 mins per km + 2 min dwell/buffer per intermediate station
      const cumulativeMinutes = Math.round(totalDist * 2.5 + i * 2);
      offsets.push(cumulativeMinutes);
    }

    return {
      totalDistanceKm: parseFloat(totalDist.toFixed(1)),
      estimatedDurationMins: offsets[offsets.length - 1] || Math.round(totalDist * 3),
      stopOffsets: offsets,
    };
  }, [builderStops]);

  // Intermediate Stop Operations
  const handleInsertIntermediateStop = (stopId: string) => {
    if (insertingAtGapIndex === null) return;
    const newIntermediates = [...routeBuilderData.intermediateStopIds];
    newIntermediates.splice(insertingAtGapIndex, 0, stopId);
    setRouteBuilderData(prev => ({
      ...prev,
      intermediateStopIds: newIntermediates,
    }));
    setInsertingAtGapIndex(null);
    setStopPickerSearch("");
  };

  const handleShiftIntermediateUp = (idx: number) => {
    if (idx <= 0) return;
    const newIntermediates = [...routeBuilderData.intermediateStopIds];
    const temp = newIntermediates[idx];
    newIntermediates[idx] = newIntermediates[idx - 1];
    newIntermediates[idx - 1] = temp;
    setRouteBuilderData(prev => ({ ...prev, intermediateStopIds: newIntermediates }));
  };

  const handleShiftIntermediateDown = (idx: number) => {
    if (idx >= routeBuilderData.intermediateStopIds.length - 1) return;
    const newIntermediates = [...routeBuilderData.intermediateStopIds];
    const temp = newIntermediates[idx];
    newIntermediates[idx] = newIntermediates[idx + 1];
    newIntermediates[idx + 1] = temp;
    setRouteBuilderData(prev => ({ ...prev, intermediateStopIds: newIntermediates }));
  };

  const handleRemoveIntermediate = (idx: number) => {
    const newIntermediates = routeBuilderData.intermediateStopIds.filter((_, i) => i !== idx);
    setRouteBuilderData(prev => ({ ...prev, intermediateStopIds: newIntermediates }));
  };

  const handleReverseRoute = () => {
    setRouteBuilderData(prev => {
      const nextDir =
        prev.direction === "HOME_TO_CAMPUS"
          ? "CAMPUS_TO_HOME"
          : prev.direction === "CAMPUS_TO_HOME"
            ? "HOME_TO_CAMPUS"
            : prev.direction;
      return {
        ...prev,
        startStopId: prev.endStopId,
        endStopId: prev.startStopId,
        originCampusId: prev.destinationCampusId,
        destinationCampusId: prev.originCampusId,
        intermediateStopIds: [...prev.intermediateStopIds].reverse(),
        direction: nextDir,
      };
    });
  };

  const handleSaveRouteFromBuilder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!routeBuilderData.name || !routeBuilderData.code) {
      toastError("Enter a route name and code");
      return;
    }
    if (!routeBuilderData.startStopId || !routeBuilderData.endStopId) {
      toastError("Choose a start stop and an end stop");
      return;
    }
    if (routeBuilderData.startStopId === routeBuilderData.endStopId && routeBuilderData.direction !== "CIRCULAR") {
      toastError("Start and end must differ unless the direction is a circular loop");
      return;
    }

    // Build the ordered stops data structure (including dynamic campus terminal nodes)
    const stopMap = new Map(stops.map(s => [s.id, s]));
    campuses.forEach(c => {
      const cStop = getTerminalStopForCampus(c, stops);
      stopMap.set(c.id, cStop);
      stopMap.set(cStop.id, cStop);
    });

    const formattedStops = builderOrderedStopIds.map((sId, idx) => {
      const stopObj = stopMap.get(sId)!;
      return {
        stopId: stopObj.id,
        stopOrder: idx + 1,
        arrivalOffsetMinutes: builderMetrics.stopOffsets[idx] || idx * 10,
        bufferTimeMinutes: 2,
        stop: stopObj,
      };
    });

    const originCampus = campuses.find(c => c.id === routeBuilderData.originCampusId || c.id === routeBuilderData.startStopId);
    const destCampus = campuses.find(c => c.id === routeBuilderData.destinationCampusId || c.id === routeBuilderData.endStopId);
    const primaryCampus = campuses.find(c => c.isPrimary) || campuses[0];
    const resolvedCampusId = (routeBuilderData.direction === "HOME_TO_CAMPUS" ? destCampus?.id : (routeBuilderData.direction === "CAMPUS_TO_HOME" ? originCampus?.id : (destCampus?.id || originCampus?.id))) || primaryCampus?.id;

    if (editingRouteId) {
      await store.updateRoute(editingRouteId, {
        name: routeBuilderData.name,
        code: routeBuilderData.code,
        description: routeBuilderData.description,
        direction: routeBuilderData.direction,
        campusId: resolvedCampusId,
        originCampusId: originCampus?.id,
        destinationCampusId: destCampus?.id,
        color: routeBuilderData.color,
        totalDistanceKm: builderMetrics.totalDistanceKm || 12,
        estimatedDurationMins: builderMetrics.estimatedDurationMins || 35,
        stops: formattedStops,
      });
      setSelectedRouteId(editingRouteId);
    } else {
      const newRoute = await store.createRoute({
        name: routeBuilderData.name,
        code: routeBuilderData.code,
        description: routeBuilderData.description,
        direction: routeBuilderData.direction,
        campusId: resolvedCampusId,
        originCampusId: originCampus?.id,
        destinationCampusId: destCampus?.id,
        color: routeBuilderData.color,
        isActive: true,
        totalDistanceKm: builderMetrics.totalDistanceKm || 12,
        estimatedDurationMins: builderMetrics.estimatedDurationMins || 35,
        stops: formattedStops,
      });
      setSelectedRouteId(newRoute.id);
    }

    setIsRouteBuilderOpen(false);
  };

  const handleDeleteRoute = async (routeId: string, routeName: string) => {
    const ok = await confirmDialog({
      title: `Delete corridor "${routeName}"?`,
      message: "Schedules on this route will be unassigned.",
      confirmLabel: "Delete corridor",
      destructive: true,
    });
    if (ok) {
      await store.deleteRoute(routeId);
      toast(`Corridor "${routeName}" deleted`);
    }
  };

  // In-page quick shift of active route stops
  const handleShiftActiveRouteStop = async (stopIdx: number, direction: "UP" | "DOWN") => {
    if (!activeRoute) return;
    const currentStops = [...activeRoute.stops];
    const targetIdx = direction === "UP" ? stopIdx - 1 : stopIdx + 1;
    if (targetIdx < 0 || targetIdx >= currentStops.length) return;

    // Swap
    const temp = currentStops[stopIdx];
    currentStops[stopIdx] = currentStops[targetIdx];
    currentStops[targetIdx] = temp;

    // Re-index
    const reindexed = currentStops.map((s, idx) => ({
      ...s,
      stopOrder: idx + 1,
      arrivalOffsetMinutes: idx * 8,
    }));

    await store.updateRoute(activeRoute.id, { stops: reindexed });
  };

  // Allocate bus handlers
  const handleAllocateBus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRoute || !selectedBusToAllocate) return;
    await store.allocateBusToRoute(Number(selectedBusToAllocate), activeRoute.id);
    toast(`Bus allocated to ${activeRoute.name}`);
    setIsAllocateBusModalOpen(false);
  };


  // Active Route Coordinates for main view
  const activeRouteCoordinates: [number, number][] = activeRoute
    ? activeRoute.stops.map(rs => [rs.stop.latitude, rs.stop.longitude])
    : stops.map(s => [s.latitude, s.longitude]);

  // Network Analytics
  const networkStats = useMemo(() => store.getNetworkStats(), [routes, stops]);
  const hubStop = stops.find(s => s.id === networkStats.hubStopId);

  const assignedTrips = trips.filter(t => t.routeId === activeRoute?.id);
  const assignedBusIds = Array.from(new Set(assignedTrips.map(t => t.busId)));
  const assignedBuses = buses.filter(b => assignedBusIds.includes(b.id));

  // Available stops for search/filter in popover (excluding already selected stops)
  const filteredAvailableStops = useMemo(() => {
    const q = stopPickerSearch.toLowerCase().trim();
    const alreadySelectedSet = new Set(builderOrderedStopIds);
    return stops
      .filter(s => !alreadySelectedSet.has(s.id))
      .filter(s => s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q) || (s.landmark && s.landmark.toLowerCase().includes(q)));
  }, [stops, builderOrderedStopIds, stopPickerSearch]);

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12">
      <PageHeader
        title={mode === "create" ? "Create a corridor" : "Routes and corridors"}
        description={mode === "create" ? "Set the stops in order and check the map." : "Pick a campus, then draw and manage its corridors on the map."}
        actions={
          <>
            {/* "Emergency override" removed: it only changed this screen (no reroute, no alerts). Planned as a real feature in docs/PLAN.md R8. */}
{mode !== "create" && (
              <Link
                href="/transport-admin/routes/corridors/create"
                data-tour="transport-admin-create-route"
                className="inline-flex items-center gap-2 h-11 px-4 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                <Plus aria-hidden className="w-4 h-4" />
                Create route
              </Link>
            )}
          </>
        }
      />

      <CorridorsCampusList
        campuses={campuses}
        routes={routes}
        commuterStudents={commuterStudents}
        selectedCampusId={selectedCampusId}
        onSelect={setSelectedCampusId}
      />

      {mode === "create" ? (
        <RouteBuilderModal
          isRouteBuilderOpen={true}
          setIsRouteBuilderOpen={setIsRouteBuilderOpen}
          editingRouteId={editingRouteId}
          routeBuilderData={routeBuilderData}
          setRouteBuilderData={setRouteBuilderData}
          insertingAtGapIndex={insertingAtGapIndex}
          setInsertingAtGapIndex={setInsertingAtGapIndex}
          stopPickerSearch={stopPickerSearch}
          setStopPickerSearch={setStopPickerSearch}
          activePickerTarget={activePickerTarget}
          setActivePickerTarget={setActivePickerTarget}
          stops={stops}
          campuses={campuses}
          handleReverseRoute={handleReverseRoute}
          handleInsertIntermediateStop={handleInsertIntermediateStop}
          handleShiftIntermediateUp={handleShiftIntermediateUp}
          handleShiftIntermediateDown={handleShiftIntermediateDown}
          handleRemoveIntermediateStop={handleRemoveIntermediate}
          handleSaveRouteFromBuilder={handleSaveRouteFromBuilder}
          builderStops={builderStops}
          builderOrderedStopIds={builderOrderedStopIds}
          builderMetrics={builderMetrics}
        />
      ) : selectedCampus ? (
        <section aria-labelledby="studio-title" className="space-y-3" data-tour="transport-admin-corridor-map">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 id="studio-title" className="text-base font-semibold text-foreground">
              Corridor map: {selectedCampus.name}
            </h2>
            <p className="text-xs text-muted-foreground">Road-snapped corridors, student walking demand and fare zones</p>
          </div>
          <TransitStudioMap
            campus={selectedCampus}
            campuses={campuses}
            routes={routes}
            selectedRouteId={selectedRouteId}
            onSelectRoute={(id) => setSelectedRouteId(id || "")}
            stops={stops}
            students={commuterStudents}
            availableRestZones={restZones}
            onSelectCampus={(c) => setSelectedCampusId(c.id)}
            onSaveCorridor={handleSaveCorridorFromStudio}
          />
        </section>
      ) : (
        <Card>
          <EmptyState
            icon={<Building2 className="w-6 h-6" />}
            title="No campuses yet"
            action={
              <Link
                href="/transport-admin/routes/locations"
                className="inline-flex items-center h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle"
              >
                Go to campuses
              </Link>
            }
          >
            Add a campus first, or wait for campuses to load.
          </EmptyState>
        </Card>
      )}
      <AllocateBusModal
        isAllocateBusModalOpen={isAllocateBusModalOpen}
        setIsAllocateBusModalOpen={setIsAllocateBusModalOpen}
        activeRoute={activeRoute}
        assignedBuses={assignedBuses}
        buses={buses}
        selectedBusToAllocate={selectedBusToAllocate}
        setSelectedBusToAllocate={setSelectedBusToAllocate}
        handleAllocateBus={handleAllocateBus}
      />
    </div>
  );
}

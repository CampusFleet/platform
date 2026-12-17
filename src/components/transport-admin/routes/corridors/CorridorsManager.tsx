"use client";

import { RouteBuilderModal } from './RouteBuilderModal';
import { ArrowRight, LayoutGrid, Map as MapIcon, Truck, Eye } from 'lucide-react';
import { Badge, Button, Card, EmptyState, PageHeader, cn, useConfirm, useToast } from '@/components/ui';
import { AllocateBusModal } from './AllocateBusModal';
import { useAutoTour } from "@/components/tour/TourProvider";
import { TA_CREATE_CORRIDOR_TOUR_ID, TA_ROUTES_TOUR_ID, taCreateCorridorTourSteps, taRoutesTourSteps } from "@/lib/tours/transport-admin";
import TransitStudioMap from "@/components/maps/TransitStudioMap";
import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useEffect, useState, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { store } from "@/lib/client-store";
import dynamic from "next/dynamic";
import { Route, RouteKind, Stop, Bus, Campus, Student } from "@/lib/types";
import { resolveCampusTerminalStop, selectNearestCampusDepot } from "@/lib/maps/corridor-stops";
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
    return store.getDefaultCampus()?.id || campuses?.[0]?.id || "";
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
      setSelectedCampusId(campuses[0].id);
    }
  }, [campuses, selectedCampusId]);

  // Dynamically resolved from campuses table in database - zero hardcoding
  const selectedCampus = useMemo(() => {
    if (!campuses || campuses.length === 0) return null;
    const match = campuses.find(c => c.id === selectedCampusId);
    if (match) return match;
    return campuses[0] || null;
  }, [campuses, selectedCampusId]);
  // One tour per screen: the corridor list (view) and the builder (create).
  useAutoTour(TA_ROUTES_TOUR_ID, taRoutesTourSteps, mode === "view" && Boolean(selectedCampus));
  useAutoTour(TA_CREATE_CORRIDOR_TOUR_ID, taCreateCorridorTourSteps, mode === "create");

  const scopedStudioRoutes = useMemo(() => {
    if (!selectedCampus) return routes;
    return routes.filter((r) => {
      if (r.routeKind === "INTER_CAMPUS") {
        if (r.originCampusId || r.destinationCampusId) {
          return r.originCampusId === selectedCampus.id || r.destinationCampusId === selectedCampus.id;
        }
        return r.campusId === selectedCampus.id;
      }
      return !r.campusId || r.campusId === selectedCampus.id;
    });
  }, [routes, selectedCampus]);

  const effectiveSelectedRouteId = useMemo(() => {
    if (selectedRouteId && scopedStudioRoutes.some((r) => r.id === selectedRouteId)) {
      return selectedRouteId;
    }
    return scopedStudioRoutes.find((r) => r.routeKind !== "INTER_CAMPUS")?.id || scopedStudioRoutes[0]?.id || "";
  }, [selectedRouteId, scopedStudioRoutes]);

  // Handler for Save Corridor from Fullscreen Transit Studio (GTFS-aligned: revenue stops only, depot on rest_zone_id)
  const handleSaveCorridorFromStudio = async (data: {
    routeId: string | null;
    routeKind: RouteKind;
    name: string;
    code: string;
    campusId: string;
    restZone: any | null;
    stops: any[];
    distanceKm: number | null;
    durationMins: number | null;
  }) => {
    try {
      if (data.routeKind === "INTER_CAMPUS") {
        toastError("Only a super admin can create or edit inter-campus routes.");
        return;
      }
      const campus = campuses.find(c => c.id === data.campusId) || selectedCampus;
      if (!campus) {
        toastError("Add a campus before creating a corridor");
        return;
      }
      const campusTerminalInfo = resolveCampusTerminalStop(campus, stops);
      const campusTerminal = campusTerminalInfo.stop;
      const isInterCampus = false;

      const existingStopMap = new Map(stops.map((s) => [s.id, s]));
      const newStops: Array<Record<string, unknown>> = [];
      const stopUpdates: Array<Record<string, unknown>> = [];

      if (!isInterCampus && campusTerminalInfo.isDraft) {
        newStops.push({
          tempId: campusTerminal.id,
          name: campusTerminal.name,
          code: campusTerminal.code,
          latitude: campusTerminal.latitude,
          longitude: campusTerminal.longitude,
          landmark: campusTerminal.landmark || "",
          geofenceRadiusMeters: campusTerminal.geofenceRadiusMeters || 100,
          campusId: campus.id,
          zoneCode: campusTerminal.zoneCode || "ZONE_B",
          isBusMergeStop: false,
        });
      }

      for (const s of data.stops) {
        if (s.id.startsWith("studio-stop-")) {
          newStops.push({
            tempId: s.id,
            name: s.name,
            code: s.code,
            latitude: s.latitude,
            longitude: s.longitude,
            landmark: s.landmark || "",
            geofenceRadiusMeters: 80,
            campusId: campus.id,
            zoneId: s.zoneId || null,
            zoneCode: s.zoneCode || "ZONE_A",
            isBusMergeStop: Boolean(s.isBusMergeStop),
          });
        } else {
          const orig = existingStopMap.get(s.id);
          if (orig) {
            const changed =
              orig.name !== s.name ||
              (orig.landmark || "") !== (s.landmark || "") ||
              Math.abs(Number(orig.latitude) - Number(s.latitude)) > 1e-6 ||
              Math.abs(Number(orig.longitude) - Number(s.longitude)) > 1e-6 ||
              (orig.zoneId || "") !== (s.zoneId || "") ||
              (orig.zoneCode || "") !== (s.zoneCode || "") ||
              Boolean(orig.isBusMergeStop) !== Boolean(s.isBusMergeStop);
            if (changed) {
              stopUpdates.push({
                id: orig.id,
                name: s.name,
                landmark: s.landmark || "",
                latitude: s.latitude,
                longitude: s.longitude,
                campusId: orig.campusId || campus.id,
                ...(s.zoneId ? { zoneId: s.zoneId } : {}),
                ...(s.zoneCode ? { zoneCode: s.zoneCode } : {}),
                isBusMergeStop: Boolean(s.isBusMergeStop),
              });
            }
          }
        }
      }

      const revenueStops = data.stops.map((s, idx) => ({
        stopId: s.id,
        stopOrder: idx + 1,
        arrivalOffsetMinutes:
          data.durationMins != null && data.stops.length > 0
            ? Math.round(
                (idx / Math.max(1, isInterCampus ? data.stops.length - 1 : data.stops.length + 1)) * data.durationMins
              )
            : 0,
        bufferTimeMinutes: Number(s.dwellMinutes) > 0 ? Number(s.dwellMinutes) : 2,
        stop: {
          id: s.id,
          name: s.name,
          code: s.code,
          latitude: s.latitude,
          longitude: s.longitude,
          landmark: s.landmark || "",
          geofenceRadiusMeters: 80,
          campusId: campus.id,
          zoneId: s.zoneId,
          zoneCode: s.zoneCode || "ZONE_A",
          isBusMergeStop: Boolean(s.isBusMergeStop),
        },
      }));

      // Build ordered revenue stops: depot is NEVER added as a stop row (stored on routes.rest_zone_id).
      // Commuter corridors are stored canonically Outer -> Campus; evening runs reverse at dispatch/render time.
      const formattedStops = isInterCampus
        ? revenueStops
        : [
            ...revenueStops,
            {
              stopId: campusTerminal.id,
              stopOrder: revenueStops.length + 1,
              arrivalOffsetMinutes: data.durationMins ?? 0,
              bufferTimeMinutes: 2,
              stop: campusTerminal,
            },
          ];

      const restZoneId = isInterCampus ? null : (data.restZone?.id ?? null);
      const metricsPatch = {
        ...(data.distanceKm != null ? { totalDistanceKm: data.distanceKm } : {}),
        ...(data.durationMins != null ? { estimatedDurationMins: data.durationMins } : {}),
      };

      if (data.routeId) {
        await store.updateRoute(data.routeId, {
          name: data.name,
          code: data.code,
          routeKind: data.routeKind,
          campusId: campus.id,
          restZoneId,
          ...metricsPatch,
          stops: formattedStops,
          newStops,
          stopUpdates,
        });
        toast(`Corridor "${data.name}" updated`);
        setSelectedRouteId(data.routeId);
      } else {
        const newRoute = await store.createRoute({
          name: data.name,
          code: data.code,
          description: data.stops.map((s) => s.name).join(", "),
          routeKind: data.routeKind || "COMMUTER",
          campusId: campus.id,
          restZoneId,
          color: "#2563EB",
          totalDistanceKm: data.distanceKm ?? 0,
          estimatedDurationMins: data.durationMins ?? 0,
          stops: formattedStops,
          newStops,
          stopUpdates,
          isActive: true,
        });
        toast(`Corridor "${data.name}" created`);
        setSelectedRouteId(newRoute.id);
      }
    } catch (err: any) {
      toastError("Could not save the corridor: " + (err?.message || "Unknown error"));
    }
  };

  // Campus Location Modal States
  const router = useRouter();
  const [selectedStopId, setSelectedStopId] = useState<string | undefined>(undefined);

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
    routeKind: RouteKind;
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
    routeKind: "COMMUTER",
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



  const activeRoute = routes.find(r => r.id === selectedRouteId) || routes[0];

  // -------------------------------------------------------------
  // STOP MANAGEMENT
  // -------------------------------------------------------------
  // Dynamically resolved Campus Terminal directly from campuses master table
  const currentCampusStop = useMemo(() => {
    // The campus being worked on (there is no primary campus).
    const primaryCampus = selectedCampus;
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
      setEditingStop(null);
    } else {
      await store.createStop(stopFormData);
    }

    setIsAddStopModalOpen(false);
  };

  const handleToggleStopMerge = async (st: Stop) => {
    const nextState = !st.isBusMergeStop;
    await store.updateStop(st.id, { isBusMergeStop: nextState });
  };

  const handleDeleteStop = async (stopId: string, stopName: string) => {
    const ok = await confirmDialog({
      title: `Delete stop "${stopName}"?`,
      message: "Stops assigned to routes, active bookings, or students must be detached first.",
      confirmLabel: "Delete stop",
      destructive: true,
    });
    if (ok) {
      try {
        await store.deleteStop(stopId);
        toast(`Stop "${stopName}" deleted`);
      } catch (err: any) {
        toastError(err?.message || "Could not delete stop");
      }
    }
  };

  // Helper wrapper removed in favor of shared resolveCampusTerminalStop in @/lib/maps/corridor-stops.

  // -------------------------------------------------------------
  // FLOWCHART ROUTE BUILDER
  // -------------------------------------------------------------
  const handleOpenCreateRoute = () => {
    setEditingRouteId(null);
    const primaryCampus = selectedCampus;
    const defaultCampusId = primaryCampus?.id || "";
    const startStop = stops[0];
    const nextRouteNum = routes.length + 101;

    setRouteBuilderData({
      name: startStop && primaryCampus ? `${startStop.name} → ${primaryCampus.name} Corridor` : "New Academic Transit Corridor",
      code: `RT-${nextRouteNum}`,
      description: "University Transit Corridor with Multiple Stations",
      routeKind: "COMMUTER",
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

    const isInterCampus = r.routeKind === "INTER_CAMPUS";
    const resolvedOriginCampusId = isInterCampus
      ? (r.originCampusId || campuses.find(c => c.id === startId || firstStopObj?.campusId === c.id || firstStopObj?.code === c.code)?.id || r.campusId)
      : undefined;
    const resolvedDestCampusId = r.destinationCampusId || campuses.find(c => c.id === endId || lastStopObj?.campusId === c.id || lastStopObj?.code === c.code)?.id || r.campusId;

    setRouteBuilderData({
      name: r.name,
      code: r.code,
      description: r.description,
      routeKind: isInterCampus ? "INTER_CAMPUS" : "COMMUTER",
      color: r.color || "#2563EB",
      startStopId: isInterCampus ? (resolvedOriginCampusId || startId) : startId,
      endStopId: resolvedDestCampusId || endId,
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
      const { stop: cStop } = resolveCampusTerminalStop(c, stops);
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
      if (prev.routeKind === "INTER_CAMPUS") {
        return {
          ...prev,
          startStopId: prev.endStopId,
          endStopId: prev.startStopId,
          originCampusId: prev.destinationCampusId,
          destinationCampusId: prev.originCampusId,
          intermediateStopIds: [...prev.intermediateStopIds].reverse(),
        };
      }
      return {
        ...prev,
        intermediateStopIds: [...prev.intermediateStopIds].reverse(),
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
    if (routeBuilderData.startStopId === routeBuilderData.endStopId) {
      toastError("Start and end stops must differ");
      return;
    }

    // Build the ordered stops data structure (including dynamic campus terminal nodes)
    const stopMap = new Map(stops.map(s => [s.id, s]));
    campuses.forEach(c => {
      const { stop: cStop } = resolveCampusTerminalStop(c, stops);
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
    const primaryCampus = selectedCampus;
    const resolvedCampusId = destCampus?.id || originCampus?.id || primaryCampus?.id;

    if (editingRouteId) {
      await store.updateRoute(editingRouteId, {
        name: routeBuilderData.name,
        code: routeBuilderData.code,
        description: routeBuilderData.description,
        routeKind: routeBuilderData.routeKind,
        campusId: resolvedCampusId,
        restZoneId: routeBuilderData.routeKind === "INTER_CAMPUS" ? null : undefined,
        originCampusId: originCampus?.id,
        destinationCampusId: destCampus?.id,
        color: routeBuilderData.color,
        totalDistanceKm: builderMetrics.totalDistanceKm || 12,
        estimatedDurationMins: builderMetrics.estimatedDurationMins || 35,
        stops: formattedStops,
      });
      setSelectedRouteId(editingRouteId);
    } else {
      const autoDepot = selectNearestCampusDepot(
        builderStops.filter((st) => st.id !== resolvedCampusId && st.id !== originCampus?.id && st.id !== destCampus?.id),
        routeBuilderData.routeKind,
        restZones,
        resolvedCampusId
      );
      const newRoute = await store.createRoute({
        name: routeBuilderData.name,
        code: routeBuilderData.code,
        description: routeBuilderData.description,
        routeKind: routeBuilderData.routeKind,
        campusId: resolvedCampusId,
        restZoneId: autoDepot?.id ?? null,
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
        description={mode === "create" ? "Set the stops in order and check the map." : "Draw and manage corridors for your campus on the map."}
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

      {mode === "create" ? (
        <RouteBuilderModal
          isRouteBuilderOpen={true}
          // Create mode is its own page: closing (Cancel) goes back to the corridors list.
          setIsRouteBuilderOpen={(open: boolean) => {
            if (!open) router.push("/transport-admin/routes/corridors");
          }}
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
            studioRole="transport_admin"
            campus={selectedCampus}
            campuses={campuses}
            routes={scopedStudioRoutes}
            selectedRouteId={effectiveSelectedRouteId}
            onSelectRoute={(id) => setSelectedRouteId(id || "")}
            stops={stops}
            transitZones={store.getTransitZones(selectedCampus.id)}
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
            title="No campus assigned"
          >
            You have no campus yet. Ask your administrator to assign your campus on Accounts and roles.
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

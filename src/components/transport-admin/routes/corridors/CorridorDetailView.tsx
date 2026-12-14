// @ts-nocheck
"use client";

import React, { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { CalendarDays, Edit3, LayoutGrid, Map, Plus, Route as RouteIcon, Trash2, Truck, X, Zap } from "lucide-react";
import { Badge, Button, Card, CardHeader, EmptyState, IconButton, Segmented, Skeleton, useConfirm, useToast } from "@/components/ui";
import { useRoutesContext } from "@/components/transport-admin/routes/RoutesContext";
import { store } from "@/lib/client-store";
import { RouteBuilderModal } from "./RouteBuilderModal";
import { AllocateBusModal } from "./AllocateBusModal";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TA_CORRIDOR_TOUR_ID, taCorridorTourSteps } from "@/lib/tours/transport-admin";

const CampusFleetMap = dynamic(() => import("@/components/maps/CampusFleetMap"), { ssr: false });
import WhereIsMyBusFlowchart from "@/components/transit/WhereIsMyBusFlowchart";

function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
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

function getTerminalStopForCampus(campus: any, currentStops: any[]): any {
  const existing = (currentStops || []).find(s => s.campusId === campus.id || s.code === campus.code);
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
    zoneCode: "ZONE_CAMPUS",
  };
}

export default function CorridorDetailView({ routeId }: { routeId: string }) {
  const router = useRouter();
  const { routes, stops, buses, trips, campuses } = useRoutesContext();

  const [routeViewMode, setRouteViewMode] = useState<"FLOWCHART" | "MAP">("FLOWCHART");
  const [selectedBusToAllocate, setSelectedBusToAllocate] = useState("");
  const [isAllocateBusModalOpen, setIsAllocateBusModalOpen] = useState(false);
  const [isOverrideActive, setIsOverrideActive] = useState(false);
  const [isRouteBuilderOpen, setIsRouteBuilderOpen] = useState(false);
  const toast = useToast();
  const confirmDialog = useConfirm();

  // Edit Mode state
  const [routeBuilderData, setRouteBuilderData] = useState({
    name: "",
    code: "",
    description: "",
    direction: "HOME_TO_CAMPUS",
    color: "#2563EB",
    startStopId: "",
    endStopId: "",
    originCampusId: "",
    destinationCampusId: "",
    intermediateStopIds: [] as string[],
  });
  const [insertingAtGapIndex, setInsertingAtGapIndex] = useState<number | null>(null);
  const [stopPickerSearch, setStopPickerSearch] = useState("");
  const [activePickerTarget, setActivePickerTarget] = useState<string | null>(null);

  const showToast = (text: string, type: "success" | "error" = "success") => {
    toast(text, { tone: type });
  };

  const activeRoute = useMemo(() => {
    if (!routes || routes.length === 0) return null;
    return routes.find(r => r.id === routeId || r.code === routeId) || null; // a wrong link shows "not found", never another corridor
  }, [routes, routeId]);
  useAutoTour(TA_CORRIDOR_TOUR_ID, taCorridorTourSteps, Boolean(activeRoute));

  const assignedBuses = useMemo(() => {
    if (!activeRoute) return [];
    return (buses || []).filter(
      b => b?.routeId === activeRoute.id || (b as any)?.currentRouteId === activeRoute.id
    );
  }, [buses, activeRoute]);

  // Enrich stops with coordinates & landmarks from master stops catalog if needed
  const corridorStops = useMemo(() => {
    if (!activeRoute?.stops) return [];
    return (activeRoute.stops || [])
      .map((rs: any, idx: number) => {
        const stopObj =
          rs?.stop ||
          (stops || []).find((s) => s.id === (rs?.stopId || rs?.stop_id)) || {
            id: rs?.stopId || rs?.stop_id || `stop-${idx}`,
            name: rs?.name || `Station ${idx + 1}`,
            code: rs?.code || `ST-${idx + 1}`,
            latitude: Number(rs?.latitude) || 29.38,
            longitude: Number(rs?.longitude) || 79.52,
            landmark: rs?.landmark || "",
            geofenceRadiusMeters: 100,
            campusId: "",
            campus: "",
            isBusMergeStop: false,
          };
        return {
          ...rs,
          stopId: stopObj.id || rs?.stopId,
          stopOrder: rs?.stopOrder ?? idx + 1,
          arrivalOffsetMinutes: rs?.arrivalOffsetMinutes ?? idx * 5,
          bufferTimeMinutes: rs?.bufferTimeMinutes ?? 2,
          stop: stopObj,
        };
      })
      .filter(Boolean);
  }, [activeRoute, stops]);

  const mapStops = useMemo(() => {
    return corridorStops.map((rs: any) => rs.stop).filter(Boolean);
  }, [corridorStops]);

  const corridorCoordinates = useMemo(() => {
    return corridorStops
      .map((rs: any) => (rs?.stop?.latitude && rs?.stop?.longitude ? [rs.stop.latitude, rs.stop.longitude] : null))
      .filter(Boolean) as [number, number][];
  }, [corridorStops]);

  // Ordered stop IDs for RouteBuilder
  const builderOrderedStopIds = useMemo(() => {
    const list: string[] = [];
    if (routeBuilderData.startStopId) list.push(routeBuilderData.startStopId);
    list.push(...routeBuilderData.intermediateStopIds);
    if (routeBuilderData.endStopId && routeBuilderData.endStopId !== routeBuilderData.startStopId) {
      list.push(routeBuilderData.endStopId);
    }
    return list;
  }, [routeBuilderData]);

  // Stops objects corresponding to the builder sequence
  const builderStops = useMemo(() => {
    const map = new Map((stops || []).map(s => [s.id, s]));
    (campuses || []).forEach(c => {
      const cStop = getTerminalStopForCampus(c, stops || []);
      map.set(c.id, cStop);
      map.set(cStop.id, cStop);
    });
    return builderOrderedStopIds.map(id => map.get(id)).filter(Boolean);
  }, [builderOrderedStopIds, stops, campuses]);

  // Calculate cumulative distances and arrival offsets in builder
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
      const cumulativeMinutes = Math.round(totalDist * 2.5 + i * 2);
      offsets.push(cumulativeMinutes);
    }
    return {
      totalDistanceKm: parseFloat(totalDist.toFixed(1)),
      estimatedDurationMins: offsets[offsets.length - 1] || Math.round(totalDist * 3),
      stopOffsets: offsets,
    };
  }, [builderStops]);

  if (!routes || routes.length === 0) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6" aria-busy="true">
        <span role="status" className="sr-only">
          Loading corridor…
        </span>
        <Skeleton className="lg:col-span-7 h-[420px] rounded-2xl" />
        <Skeleton className="lg:col-span-5 h-[420px] rounded-2xl" />
      </div>
    );
  }

  if (!activeRoute) {
    return (
      <Card>
        <EmptyState
          icon={<RouteIcon className="w-6 h-6" />}
          title="Corridor not found"
          action={
            <Button variant="secondary" onClick={() => router.push("/transport-admin/routes")}>
              Back to corridors
            </Button>
          }
        >
          <span className="font-mono">Route ID: {routeId}</span>
        </EmptyState>
      </Card>
    );
  }

  // Open Edit Mode pre-populated with activeRoute in Transit Studio Map
  const handleOpenEditRoute = () => {
    if (!activeRoute) return;
    router.push(`/transport-admin/routes?routeId=${encodeURIComponent(activeRoute.id)}`);
  };

  // Route Builder Intermediate Stop Operations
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

  const handleRemoveIntermediateStop = (idx: number) => {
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
      showToast("Enter a corridor name and route code", "error");
      return;
    }
    if (!routeBuilderData.startStopId || !routeBuilderData.endStopId) {
      showToast("Choose a start stop and an end stop", "error");
      return;
    }

    const stopMap = new Map((stops || []).map(s => [s.id, s]));
    (campuses || []).forEach(c => {
      const cStop = getTerminalStopForCampus(c, stops || []);
      stopMap.set(c.id, cStop);
      stopMap.set(cStop.id, cStop);
    });

    const formattedStops = builderOrderedStopIds.map((sId, idx) => {
      const stopObj = stopMap.get(sId)!;
      return {
        stopId: stopObj?.id || sId,
        stopOrder: idx + 1,
        arrivalOffsetMinutes: builderMetrics.stopOffsets[idx] || idx * 10,
        bufferTimeMinutes: 2,
        stop: stopObj,
      };
    });

    const originCampus = campuses.find(c => c.id === routeBuilderData.originCampusId || c.id === routeBuilderData.startStopId);
    const destCampus = campuses.find(c => c.id === routeBuilderData.destinationCampusId || c.id === routeBuilderData.endStopId);
    const primaryCampus = campuses[0];
    const resolvedCampusId = (routeBuilderData.direction === "HOME_TO_CAMPUS" ? destCampus?.id : (routeBuilderData.direction === "CAMPUS_TO_HOME" ? originCampus?.id : (destCampus?.id || originCampus?.id))) || primaryCampus?.id;

    try {
      await store.updateRoute(activeRoute.id, {
        name: routeBuilderData.name,
        code: routeBuilderData.code,
        description: routeBuilderData.description,
        direction: routeBuilderData.direction,
        campusId: resolvedCampusId,
        originCampusId: originCampus?.id,
        destinationCampusId: destCampus?.id,
        color: routeBuilderData.color,
        totalDistanceKm: builderMetrics.totalDistanceKm || activeRoute.totalDistanceKm || 12,
        estimatedDurationMins: builderMetrics.estimatedDurationMins || activeRoute.estimatedDurationMins || 35,
        stops: formattedStops,
      });
      showToast("Corridor updated and synchronized successfully!");
      setIsRouteBuilderOpen(false);
    } catch (err: any) {
      showToast(`Could not save the corridor: ${err?.message || "Unknown error"}`, "error");
    }
  };

  // Bus Allocation
  const handleAllocateBus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBusToAllocate) return;
    try {
      const busId = Number(selectedBusToAllocate);
      await store.updateBus(busId, {
        routeId: activeRoute.id,
        currentRouteId: activeRoute.id,
      });
      setIsAllocateBusModalOpen(false);
      setSelectedBusToAllocate("");
      showToast(`Bus allocated to ${activeRoute.name}!`);
    } catch (err: any) {
      showToast(`Could not allocate the bus: ${err?.message || "Unknown error"}`, "error");
    }
  };

  const handleDeallocateBus = async (busId: number) => {
    const ok = await confirmDialog({
      title: "Unassign this bus?",
      message: `The bus will no longer run on ${activeRoute.name}.`,
      confirmLabel: "Unassign bus",
      destructive: true,
    });
    if (!ok) return;
    try {
      await store.updateBus(busId, {
        routeId: null,
        currentRouteId: null,
      });
      showToast("Bus deallocated from corridor.");
    } catch (err: any) {
      showToast(`Could not unassign the bus: ${err?.message || "Unknown error"}`, "error");
    }
  };

  const handleDeleteRoute = async () => {
    const ok = await confirmDialog({
      title: `Delete ${activeRoute.name}?`,
      message: `Corridor ${activeRoute.code} will be deleted permanently. This cannot be undone.`,
      confirmLabel: "Delete corridor",
      destructive: true,
    });
    if (!ok) {
      return;
    }
    try {
      await store.deleteRoute(activeRoute.id);
      showToast(`${activeRoute.name} deleted`);
      router.push("/transport-admin/routes");
    } catch (err: any) {
      showToast(`Could not delete the corridor: ${err?.message || "Unknown error"}`, "error");
    }
  };

  const activeTrips = (trips || []).filter(t => t && (t.routeId === activeRoute.id || (t as any).route_id === activeRoute.id));
  const liveTripsCount = activeTrips.filter(t => t?.status === "IN_TRANSIT" || (t as any)?.status === "IN_PROGRESS").length;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pb-12">
        <div className="lg:col-span-7 space-y-4 min-w-0">
          <Card className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span aria-hidden className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: activeRoute.color || "#7c3aed" }} />
                  <h2 className="text-base font-semibold text-foreground break-words">{activeRoute.name}</h2>
                  {activeRoute.code && <Badge className="font-mono">{activeRoute.code}</Badge>}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                  {activeRoute.totalDistanceKm || activeRoute.distanceKm || 0} km
                  {activeRoute.estimatedDurationMins ? ` · about ${activeRoute.estimatedDurationMins} min` : ""}
                  {activeRoute.direction ? ` · ${String(activeRoute.direction).replace(/_/g, " ").toLowerCase()}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" onClick={handleOpenEditRoute} data-tour="transport-admin-corridor-edit">
                  <Edit3 aria-hidden className="w-4 h-4" />
                  Edit
                </Button>
                <IconButton
                  label={`Delete ${activeRoute.name}`}
                  icon={<Trash2 className="w-4 h-4" />}
                  variant="secondary"
                  className="text-danger hover:bg-danger-soft"
                  onClick={handleDeleteRoute}
                />
              </div>
            </div>

            <Segmented
              label="Corridor view"
              value={routeViewMode}
              onChange={setRouteViewMode}
              options={[
                {
                  value: "FLOWCHART",
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      <LayoutGrid aria-hidden className="w-4 h-4" /> Stops
                    </span>
                  ),
                },
                {
                  value: "MAP",
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      <Map aria-hidden className="w-4 h-4" /> Map
                    </span>
                  ),
                },
              ]}
            />

            <div className="h-[420px] sm:h-[500px] bg-subtle rounded-xl border border-border overflow-hidden relative isolate" data-tour="transport-admin-corridor-stops">
              {routeViewMode === "MAP" ? (
                <CampusFleetMap stops={mapStops.length > 0 ? mapStops : stops} campuses={campuses} routeCoordinates={corridorCoordinates} height="100%" />
              ) : (
                <WhereIsMyBusFlowchart route={{ ...activeRoute, stops: corridorStops }} stops={stops} buses={assignedBuses} bus={assignedBuses[0] || null} />
              )}
            </div>
          </Card>

          <Card>
            <CardHeader
              icon={<Truck className="w-5 h-5" />}
              title="Buses on this corridor"
              action={
                <Button size="sm" variant="secondary" className="h-11 sm:h-9" onClick={() => setIsAllocateBusModalOpen(true)} data-tour="transport-admin-corridor-assign-bus">
                  <Plus aria-hidden className="w-4 h-4" />
                  Assign bus
                </Button>
              }
            />
            {assignedBuses.length > 0 ? (
              <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {assignedBuses.map((b) => (
                  <li key={b.id} className="p-3 bg-subtle rounded-xl flex items-center justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground truncate">Bus {String(b.busNumber || "").replace("Bus ", "")}</p>
                      <p className="text-xs text-muted-foreground truncate">
                        {b.registrationNo || "Registration not set"} · {b.capacity ? `${b.capacity} seats` : "Seats not set"}
                      </p>
                    </div>
                    <IconButton
                      label={`Unassign bus ${b.busNumber}`}
                      icon={<X className="w-4 h-4" />}
                      className="text-danger hover:bg-danger-soft shrink-0"
                      onClick={() => handleDeallocateBus(b.id)}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="p-4 text-center text-sm text-muted-foreground border border-dashed border-border rounded-xl">No buses on this corridor yet.</p>
            )}
          </Card>
        </div>

        <div className="lg:col-span-5 min-w-0">
          <Card className="space-y-3">
            <CardHeader
              icon={<Zap className="w-5 h-5" />}
              title="Trips"
              action={
                <Badge tone={liveTripsCount > 0 ? "green" : "neutral"} dot={liveTripsCount > 0}>
                  <span className="tabular-nums">{liveTripsCount}</span> live
                </Badge>
              }
            />
            {activeTrips.length > 0 ? (
              <ul className="space-y-3">
                {activeTrips.map((trip) => {
                  const assignedBus = (buses || []).find((b) => b.id === trip.busId || String(b.id) === String(trip.busId));
                  const manifestCount = Array.isArray(trip?.manifest)
                    ? trip.manifest.length
                    : Array.isArray((trip as any)?.reservations)
                    ? (trip as any).reservations.length
                    : typeof (trip as any)?.occupancy === "number"
                    ? (trip as any).occupancy
                    : 0;
                  const isLive = trip.status === "IN_TRANSIT" || (trip as any)?.status === "IN_PROGRESS";
                  const statusLabel = isLive ? "Live" : trip.status ? String(trip.status).charAt(0) + String(trip.status).slice(1).toLowerCase().replace(/_/g, " ") : "Scheduled";
                  return (
                    <li key={trip.id} className="p-3 rounded-xl border border-border space-y-2">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-foreground truncate">{assignedBus?.busNumber ? `Bus ${assignedBus.busNumber}` : "Bus not set"}</p>
                          <p className="text-xs font-mono text-muted-foreground truncate">Trip {trip.tripCode || (trip.id ? trip.id.substring(0, 6) : "")}</p>
                        </div>
                        <Badge tone={isLive ? "green" : trip.status === "COMPLETED" ? "neutral" : "blue"} dot={isLive}>
                          {statusLabel}
                        </Badge>
                      </div>
                      <dl className="grid grid-cols-2 gap-2">
                        <div className="bg-subtle rounded-lg p-2">
                          <dt className="text-xs text-muted-foreground">Departed</dt>
                          <dd className="text-sm font-medium tabular-nums text-foreground">{trip.startedAt || (trip as any).departureTime || (trip as any).startTime || "Not yet"}</dd>
                        </div>
                        <div className="bg-subtle rounded-lg p-2">
                          <dt className="text-xs text-muted-foreground">Occupancy</dt>
                          <dd className="text-sm font-medium tabular-nums text-foreground">
                            {manifestCount} / {assignedBus?.capacity || 40}
                          </dd>
                        </div>
                      </dl>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState icon={<CalendarDays className="w-6 h-6" />} title="No trips today">
                Schedule a trip on this corridor from the Trips page.
              </EmptyState>
            )}
          </Card>
        </div>
      </div>

      {/* Interactive Corridor Studio / Edit Mode Modal */}
      <RouteBuilderModal
        isRouteBuilderOpen={isRouteBuilderOpen}
        setIsRouteBuilderOpen={setIsRouteBuilderOpen}
        editingRouteId={activeRoute?.id}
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
        handleRemoveIntermediateStop={handleRemoveIntermediateStop}
        handleSaveRouteFromBuilder={handleSaveRouteFromBuilder}
        builderStops={builderStops}
        builderOrderedStopIds={builderOrderedStopIds}
        builderMetrics={builderMetrics}
        asModal={true}
      />

      {/* Allocate Bus Modal */}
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

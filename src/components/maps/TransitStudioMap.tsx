// @ts-nocheck
"use client";

import React, { useEffect, useRef, useState, useMemo } from "react";
import {
  TransitStudioMapController,
  StudioCampusAnchor,
  StudioRestZoneAnchor,
  StudioStop,
} from "@/lib/maps/TransitStudioMapController";
import { Campus, Stop, Student, Route } from "@/lib/types";
import { cn, useToast } from "@/components/ui";
import { TransitStudioToolbar } from "./TransitStudioToolbar";
import { TransitStudioHub } from "./TransitStudioHub";
import { TransitStudioPipeline } from "./TransitStudioPipeline";
import { DepotInspector, StopInspector } from "./TransitStudioInspectors";
import { TransitStudioDepotManager } from "./TransitStudioDepotManager";
import { useElementHeight, useIsPhone } from "./transitStudioUi";
import { useStudioDepots } from "./useStudioDepots";
import { deriveRestZonesFromDatabase } from "./transitStudioRestZones";
import { networkDemandStops, type DemandScope } from "@/lib/maps/demand-scope";
import {
  detectBacktrackStops,
  filterDepotsForCampus,
  normalizeStudioRouteStops,
  suggestStopOrder,
} from "@/lib/maps/corridor-stops";

export { deriveRestZonesFromDatabase };

export interface TransitStudioMapProps {
  campus: Campus;
  campuses: Campus[];
  routes?: Route[];
  selectedRouteId?: string | null;
  onSelectRoute?: (routeId: string | null) => void;
  onSelectCampus?: (campus: Campus) => void;
  stops: Stop[];
  students: Student[];
  availableRestZones?: StudioRestZoneAnchor[];
  initialRestZone?: StudioRestZoneAnchor;
  initialStops?: StudioStop[];
  routeName?: string;
  routeCode?: string;
  onSaveCorridor?: (data: {
    routeId: string | null;
    direction: Route["direction"];
    name: string;
    code: string;
    campusId: string;
    restZone: StudioRestZoneAnchor | null;
    stops: StudioStop[];
    distanceKm: number | null;
    durationMins: number | null;
  }) => Promise<void>;
  onClose?: () => void;
}

export default function TransitStudioMap({
  campus,
  campuses = [],
  routes = [],
  selectedRouteId = null,
  onSelectRoute,
  onSelectCampus,
  stops = [],
  students = [],
  availableRestZones,
  initialRestZone,
  initialStops = [],
  routeName = "Corridor 1",
  routeCode = "CR-101",
  onSaveCorridor,
  onClose,
}: TransitStudioMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<TransitStudioMapController | null>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const dockHeight = useElementHeight(dockRef);
  const isPhone = useIsPhone();
  const toast = useToast();

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [studioMode, setStudioMode] = useState<"ADD_STOP" | "EDIT_PINS" | "INSPECT" | "VIEW">("VIEW");
  const [showDepotLeg, setShowDepotLeg] = useState(true);
  const [isDemandVisible, setIsDemandVisible] = useState(true);
  const [demandScope, setDemandScope] = useState<DemandScope>("ROUTE");
  // Stops of every route of this campus, used by the Students "All routes" scope.
  const networkStops = useMemo(() => networkDemandStops(routes, campus.id, stops), [routes, campus.id, stops]);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  // Minimization toggles for HUD elements - all points can minimize to a button and toggle
  const [isHubExpanded, setIsHubExpanded] = useState(false);
  const [isToolsExpanded, setIsToolsExpanded] = useState(true);

  // Theme observer: light in light mode, black in dark mode
  const [isDark, setIsDark] = useState(false);
  useEffect(() => {
    const updateTheme = () => {
      setIsDark(document.documentElement.classList.contains("dark"));
    };
    updateTheme();
    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  // Active Route ID selected from the dropdown
  const [activeRouteId, setActiveRouteId] = useState<string | null>(selectedRouteId || null);

  // Corridor Attributes
  const [name, setName] = useState(routeName);
  const [code, setCode] = useState(routeCode);
  const [routeDirection, setRouteDirection] = useState<Route["direction"]>("HOME_TO_CAMPUS");

  // Only real depots belonging strictly to this campus (never synthetic fallback depots or other campuses' depots).
  const dynamicRestZones = useMemo(() => {
    const source = availableRestZones && availableRestZones.length > 0 ? availableRestZones : [];
    return filterDepotsForCampus(source, campus.id);
  }, [availableRestZones, campus.id]);

  const [selectedRestZone, setSelectedRestZone] = useState<StudioRestZoneAnchor | null>(() => {
    if (initialRestZone && initialRestZone.campusId === campus.id) return initialRestZone;
    return null;
  });

  const {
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
  } = useStudioDepots({ campus, dynamicRestZones, controllerRef, selectedRestZone, setSelectedRestZone });

  // Active Intermediate Stops
  const [studioStops, setStudioStops] = useState<StudioStop[]>(() => {
    if (initialStops && initialStops.length > 0) {
      return initialStops.map((s, idx) => ({ ...s, order: s.order ?? idx + 1 }));
    }
    // A new corridor starts empty: stops are added by the admin (never three arbitrary stops).
    return ([] as Stop[]).map((s, idx) => ({
      id: s.id,
      name: s.name,
      code: s.code,
      latitude: s.latitude,
      longitude: s.longitude,
      landmark: s.landmark,
      zoneCode: s.zoneCode || "ZONE_A",
      isBusMergeStop: Boolean(s.isBusMergeStop),
      dwellMinutes: 2,
      order: idx + 1,
    }));
  });

  const [inspectedStop, setInspectedStop] = useState<StudioStop | null>(null);
  const [inspectedDepot, setInspectedDepot] = useState<StudioRestZoneAnchor | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Real-time Metrics (never seeded with placeholder numbers)
  const [routeMetrics, setRouteMetrics] = useState<{ distanceKm: number | null; durationMins: number | null }>({
    distanceKm: null,
    durationMins: null,
  });
  const [demandMetrics, setDemandMetrics] = useState({
    total: 0,
    walkable: 0,
    moderate: 0,
    underserved: 0,
    walkablePercent: 0,
  });
  const backtrackWarnings = useMemo(
    () => detectBacktrackStops(studioStops, campus, routeDirection),
    [studioStops, campus, routeDirection]
  );
  // Keep latest depot accessible inside controller callbacks registered once per campus.
  const selectedRestZoneRef = useRef<StudioRestZoneAnchor | null>(selectedRestZone);
  selectedRestZoneRef.current = selectedRestZone;
  const depotListRef = useRef<StudioRestZoneAnchor[]>(depotList);
  depotListRef.current = depotList;
  const routesRef = useRef<Route[]>(routes);
  routesRef.current = routes;
  const stopsRef = useRef<Stop[]>(stops);
  stopsRef.current = stops;

  // Campus Anchor
  const campusAnchor: StudioCampusAnchor = useMemo(() => ({
    id: campus.id,
    name: campus.name,
    code: campus.code,
    latitude: campus.latitude,
    longitude: campus.longitude,
    landmark: campus.landmark || `${campus.name} Terminal`,
  }), [campus]);

  // Initialize Map Controller
  useEffect(() => {
    if (!containerRef.current) return;

    const controller = new TransitStudioMapController({
      zoom: 13,
      tileTheme: isDark ? "CARTO_DARK" : "GOOGLE_STREETS",
      onStopClick: (stop) => {
        setInspectedDepot(null);
        setInspectedStop(stop);
      },
      onRestZoneClick: (rz) => {
        setInspectedStop(null);
        setInspectedDepot(rz);
      },
      onRestZoneMoved: (lat, lng) => {
        handleMoveDepot(lat, lng);
      },
      onStopMoved: (stopId, lat, lng) => {
        setStudioStops(prev =>
          prev.map(s => (s.id === stopId ? { ...s, latitude: lat, longitude: lng } : s))
        );
      },
      onMapClickAddStop: async (lat, lng) => {
        let stopName = `Stop #${studioStops.length + 1}`;
        let landmark = "Transit Point";

        try {
          const res = await fetch(`/api/geo/reverse-geocode?lat=${lat}&lng=${lng}`);
          if (res.ok) {
            const data = await res.json();
            if (data.address) {
              const parts = data.address.split(",");
              stopName = parts[0]?.trim() || stopName;
              landmark = parts[1]?.trim() || landmark;
            }
          }
        } catch {}

        const newStop: StudioStop = {
          id: `studio-stop-${Date.now()}`,
          name: stopName,
          code: `ST-${100 + studioStops.length + 1}`,
          latitude: lat,
          longitude: lng,
          landmark,
          zoneCode: "ZONE_A",
          isBusMergeStop: false,
          dwellMinutes: 2,
          order: studioStops.length + 1,
        };

        setStudioStops(prev => [...prev, newStop]);
        setInspectedStop(newStop);
      },
      onDemandMetricsCalculated: (metrics) => {
        setDemandMetrics(metrics);
      },
      onRouteMetricsCalculated: (metrics) => {
        setRouteMetrics(metrics);
      },
    });

    controller.initialize(containerRef.current, {
      latitude: campus.latitude,
      longitude: campus.longitude,
    }).then(() => {
      controller.setCampusAnchor(campusAnchor);
      controller.setRouteDirection(routeDirection);
      controller.setShowDepotLeg(showDepotLeg);
      controller.setDemandStudents(students);
      controller.setDemandLayerVisibility(isDemandVisible);
      controller.setDemandScope(demandScope, networkStops);

      const targetRouteId = selectedRouteId || activeRouteId || routesRef.current[0]?.id;
      if (targetRouteId) {
        loadRouteIntoStudio(targetRouteId);
      } else {
        controller.setRestZoneAnchor(selectedRestZoneRef.current);
        controller.setStops(studioStops);
        controller.fitRouteBounds();
      }
    });

    controllerRef.current = controller;

    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, [campus.id]);

  // Sync Dark Mode dynamically with Google Maps
  useEffect(() => {
    if (controllerRef.current) {
      controllerRef.current.setDarkMode(isDark);
    }
  }, [isDark]);

  // Sync Campus Anchor Updates
  useEffect(() => {
    if (controllerRef.current) {
      controllerRef.current.setCampusAnchor(campusAnchor);
    }
  }, [campusAnchor]);

  // Sync Route Direction
  useEffect(() => {
    if (controllerRef.current) {
      controllerRef.current.setRouteDirection(routeDirection);
    }
  }, [routeDirection]);

  // Sync Depot Deadhead Leg Visibility
  useEffect(() => {
    if (controllerRef.current) {
      controllerRef.current.setShowDepotLeg(showDepotLeg);
    }
  }, [showDepotLeg]);

  // Sync Rest Zone Updates
  useEffect(() => {
    if (controllerRef.current) {
      controllerRef.current.setRestZoneAnchor(selectedRestZone);
    }
  }, [selectedRestZone]);

  // Sync Stops Updates
  useEffect(() => {
    if (controllerRef.current) {
      controllerRef.current.setStops(studioStops, inspectedStop?.id);
    }
  }, [studioStops, inspectedStop?.id]);

  // Sync Demand Layer Visibility
  useEffect(() => {
    if (controllerRef.current) {
      controllerRef.current.setDemandLayerVisibility(isDemandVisible);
    }
  }, [isDemandVisible]);

  // Sync Students scope (this route / all routes)
  useEffect(() => {
    controllerRef.current?.setDemandScope(demandScope, networkStops);
  }, [demandScope, networkStops]);

  // Sync Studio Mode (ADD_STOP / VIEW)
  useEffect(() => {
    if (controllerRef.current) {
      controllerRef.current.setStudioMode(studioMode);
    }
  }, [studioMode]);

  // Stop Reordering Handlers
  const handleMoveStopUp = (index: number) => {
    if (index <= 0) return;
    const next = [...studioStops];
    const temp = next[index];
    next[index] = next[index - 1];
    next[index - 1] = temp;
    next.forEach((s, i) => { s.order = i + 1; });
    setStudioStops(next);
  };

  const handleMoveStopDown = (index: number) => {
    if (index >= studioStops.length - 1) return;
    const next = [...studioStops];
    const temp = next[index];
    next[index] = next[index + 1];
    next[index + 1] = temp;
    next.forEach((s, i) => { s.order = i + 1; });
    setStudioStops(next);
  };

  const handleDeleteStop = (id: string) => {
    const next = studioStops.filter(s => s.id !== id);
    next.forEach((s, i) => { s.order = i + 1; });
    setStudioStops(next);
    if (inspectedStop?.id === id) setInspectedStop(null);
  };

  const handleUpdateInspectedStop = (updates: Partial<StudioStop>) => {
    if (!inspectedStop) return;
    const updated = { ...inspectedStop, ...updates };
    setInspectedStop(updated);
    setStudioStops(prev => prev.map(s => (s.id === updated.id ? updated : s)));
  };

  const handleToggleMergeStop = async (stop: StudioStop) => {
    const nextState = !stop.isBusMergeStop;
    const updated = { ...stop, isBusMergeStop: nextState };
    setInspectedStop(updated);
    setStudioStops(prev => prev.map(s => (s.id === stop.id ? updated : s)));

    // If this is an existing database stop, persist to database API immediately
    if (stop.id && !stop.id.startsWith("studio-stop-")) {
      try {
        await fetch(`/api/stops/${encodeURIComponent(stop.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isBusMergeStop: nextState }),
        });
      } catch (e) {
        console.warn("Failed to persist merge stop state to database:", e);
      }
    }
  };

  const handleMoveDepot = async (lat: number, lng: number) => {
    const prevDepot = selectedRestZoneRef.current;
    if (!prevDepot) return;
    const nextDepot = { ...prevDepot, latitude: lat, longitude: lng };
    setSelectedRestZone(nextDepot);
    setDepotList(prev => prev.map(d => (d.id === prevDepot.id ? nextDepot : d)));
    if (inspectedDepot && inspectedDepot.id === prevDepot.id) {
      setInspectedDepot(nextDepot);
    }
    try {
      const res = await fetch("/api/rest-zones", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: prevDepot.id, latitude: lat, longitude: lng }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || err.message || "Failed to move depot.");
      }
      toast("Depot location saved.");
    } catch (e: any) {
      setSelectedRestZone(prevDepot);
      setDepotList(prev => prev.map(d => (d.id === prevDepot.id ? prevDepot : d)));
      if (inspectedDepot && inspectedDepot.id === prevDepot.id) {
        setInspectedDepot(prevDepot);
      }
      toast("Could not save depot position: " + (e?.message || "Unknown error"), { tone: "error" });
    }
  };

  const handleUpdateInspectedDepot = async (updates: Partial<StudioRestZoneAnchor>) => {
    if (!inspectedDepot) return;
    const prevDepot = inspectedDepot;
    const updated = { ...prevDepot, ...updates };
    setInspectedDepot(updated);
    setSelectedRestZone(prev => (prev && prev.id === updated.id ? updated : prev));
    setDepotList(prev => prev.map(d => (d.id === updated.id ? updated : d)));

    try {
      const res = await fetch("/api/rest-zones", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updated),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || err.message || "Failed to update depot.");
      }
    } catch (e: any) {
      setInspectedDepot(prevDepot);
      setSelectedRestZone(prev => (prev && prev.id === prevDepot.id ? prevDepot : prev));
      setDepotList(prev => prev.map(d => (d.id === prevDepot.id ? prevDepot : d)));
      toast("Could not update depot: " + (e?.message || "Unknown error"), { tone: "error" });
    }
  };

  // Load an existing corridor route from database into the studio map
  const loadRouteIntoStudio = (routeId: string) => {
    const foundRoute = routesRef.current.find(r => r.id === routeId);
    if (!foundRoute) return;

    setName(foundRoute.name);
    setCode(foundRoute.code);
    const direction = foundRoute.direction || "HOME_TO_CAMPUS";
    setRouteDirection(direction);

    // If route belongs to another campus, switch the campus hub
    const targetCampusId = foundRoute.campusId || foundRoute.originCampusId;
    if (targetCampusId && targetCampusId !== campus.id) {
      const matchedCampus = campuses.find(c => c.id === targetCampusId);
      if (matchedCampus && onSelectCampus) {
        onSelectCampus(matchedCampus);
        return;
      }
    }

    const campusDepots = filterDepotsForCampus(depotListRef.current, campus.id);
    const { stops: reordered, matchedDepot } = normalizeStudioRouteStops(
      foundRoute,
      stopsRef.current,
      campus,
      campusDepots
    );

    setStudioStops(reordered);
    setSelectedRestZone(matchedDepot);
    // No stop is selected on load: the Stop panel opens only when the admin taps a stop.
    setInspectedStop(null);
    setInspectedDepot(null);
    setRouteMetrics({ distanceKm: null, durationMins: null });

    if (controllerRef.current) {
      controllerRef.current.setRouteDirection(direction);
      controllerRef.current.setRestZoneAnchor(matchedDepot);
      controllerRef.current.setStops(reordered);
      controllerRef.current.fitRouteBounds();
    }
  };

  // Synchronize when external selectedRouteId prop changes or routes change
  useEffect(() => {
    if (selectedRouteId) {
      setActiveRouteId(selectedRouteId);
      loadRouteIntoStudio(selectedRouteId);
    }
  }, [selectedRouteId, routes.length]);

  // Route selector dropdown handler
  const handleSelectRoute = (val: string) => {
    if (val === "__NEW__") {
      setActiveRouteId(null);
      if (onSelectRoute) onSelectRoute(null);
      setName(`New Corridor ${routes.length + 1}`);
      setCode(`CR-${100 + routes.length + 1}`);
      setRouteDirection("HOME_TO_CAMPUS");
      setSelectedRestZone(null);
      setRouteMetrics({ distanceKm: null, durationMins: null });
      setStudioStops([]);
      setStudioMode("ADD_STOP");
      if (controllerRef.current) {
        controllerRef.current.setRouteDirection("HOME_TO_CAMPUS");
        controllerRef.current.setRestZoneAnchor(null);
        controllerRef.current.setStops([]);
      }
    } else {
      setActiveRouteId(val);
      if (onSelectRoute) onSelectRoute(val);
      loadRouteIntoStudio(val);
    }
  };

  // Reverse Route
  const handleReverseRoute = () => {
    const reversed = [...studioStops].reverse().map((s, idx) => ({
      ...s,
      order: idx + 1,
    }));
    setStudioStops(reversed);
  };

  // Save Corridor
  const handleSave = async () => {
    if (!name || !code) {
      toast("Enter a corridor name and route code.", { tone: "error" });
      return;
    }
    if (studioStops.length === 0) {
      toast("Add at least one stop for this corridor.", { tone: "error" });
      return;
    }

    setIsSaving(true);
    try {
      if (onSaveCorridor) {
        await onSaveCorridor({
          routeId: activeRouteId,
          direction: routeDirection,
          name,
          code,
          campusId: campus.id,
          restZone: selectedRestZone,
          stops: studioStops,
          distanceKm: routeMetrics.distanceKm,
          durationMins: routeMetrics.durationMins,
        });
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleFixStopOrder = () => {
    setStudioStops((prev) => suggestStopOrder(prev, campus, routeDirection));
  };

  const getMapCenter = () => controllerRef.current?.getCenter();
  const openDepotManager = () => {
    setDepotModalTab("LIST");
    setIsDepotManagerOpen(true);
  };

  return (
    <div
      className={cn(
        "relative w-full overflow-hidden bg-subtle text-foreground rounded-2xl border border-border shadow-sm flex flex-col",
        // z-[45]: above the app header (z-40), below sheets, confirm dialogs (z-50) and toasts (z-60).
        isFullscreen ? "fixed inset-0 z-[45] rounded-none border-0 h-[100dvh] w-full" : "h-[85dvh] min-h-[560px]"
      )}
    >
      <TransitStudioToolbar
        hub={
          <TransitStudioHub
            asSheet={isPhone}
            open={isHubExpanded}
            onClose={() => setIsHubExpanded(false)}
            campus={campus}
            routes={routes}
            activeRouteId={activeRouteId}
            onSelectRoute={handleSelectRoute}
            name={name}
            onNameChange={setName}
            code={code}
            onCodeChange={setCode}
            depotList={depotList}
            selectedRestZone={selectedRestZone}
            onSelectRestZone={setSelectedRestZone}
            onManageDepots={openDepotManager}
            onAddDepot={() => {
              handleOpenCreateDepot();
              setIsDepotManagerOpen(true);
            }}
          />
        }
        dockRef={dockRef}
        isHubExpanded={isHubExpanded}
        setIsHubExpanded={setIsHubExpanded}
        name={name}
        code={code}
        routeMetrics={routeMetrics}
        isSidebarOpen={isSidebarOpen}
        setIsSidebarOpen={setIsSidebarOpen}
        studioStops={studioStops}
        isToolsExpanded={isToolsExpanded}
        setIsToolsExpanded={setIsToolsExpanded}
        studioMode={studioMode}
        setStudioMode={setStudioMode}
        hasDepot={Boolean(selectedRestZone)}
        showDepotLeg={showDepotLeg}
        setShowDepotLeg={setShowDepotLeg}
        isDemandVisible={isDemandVisible}
        demandScope={demandScope}
        setDemandScope={setDemandScope}
        setIsDemandVisible={setIsDemandVisible}
        demandMetrics={demandMetrics}
        handleReverseRoute={handleReverseRoute}
        isFullscreen={isFullscreen}
        setIsFullscreen={setIsFullscreen}
        isSaving={isSaving}
        handleSave={handleSave}
        onClose={onClose}
      />

      {/* Map canvas (Google Maps renders into this element) */}
      <div ref={containerRef} className="w-full h-full relative isolate" />

      <TransitStudioPipeline
        open={isSidebarOpen}
        top={(dockHeight || 44) + 20}
        onClose={() => setIsSidebarOpen(false)}
        campus={campus}
        direction={routeDirection}
        name={name}
        onNameChange={setName}
        code={code}
        onCodeChange={setCode}
        routeMetrics={routeMetrics}
        studioStops={studioStops}
        backtrackWarnings={backtrackWarnings}
        onFixStopOrder={handleFixStopOrder}
        inspectedStopId={inspectedStop?.id}
        onInspectStop={(stop) => {
          setInspectedDepot(null);
          setInspectedStop(stop);
        }}
        onMoveUp={handleMoveStopUp}
        onMoveDown={handleMoveStopDown}
        onDeleteStop={handleDeleteStop}
        selectedRestZone={selectedRestZone}
        isDepotInspected={Boolean(selectedRestZone && inspectedDepot?.id === selectedRestZone.id)}
        onInspectDepot={() => {
          if (!selectedRestZone) return;
          setInspectedStop(null);
          setInspectedDepot(selectedRestZone);
        }}
        onManageDepots={openDepotManager}
      />

      {inspectedStop && (
        <StopInspector
          stop={inspectedStop}
          onChange={handleUpdateInspectedStop}
          onToggleMerge={handleToggleMergeStop}
          onDelete={handleDeleteStop}
          onClose={() => setInspectedStop(null)}
          getMapCenter={getMapCenter}
        />
      )}

      {inspectedDepot && (
        <DepotInspector
          depot={inspectedDepot}
          onChange={handleUpdateInspectedDepot}
          onOpenManager={openDepotManager}
          onClose={() => setInspectedDepot(null)}
          getMapCenter={getMapCenter}
        />
      )}

      <TransitStudioDepotManager
        open={isDepotManagerOpen}
        onClose={() => setIsDepotManagerOpen(false)}
        tab={depotModalTab}
        onShowList={() => setDepotModalTab("LIST")}
        onOpenCreate={handleOpenCreateDepot}
        onOpenEdit={handleOpenEditDepot}
        onDelete={handleDeleteDepot}
        onSelect={(depot) => {
          setSelectedRestZone(depot);
          setIsDepotManagerOpen(false);
        }}
        depotList={depotList}
        campuses={campuses}
        selectedRestZoneId={selectedRestZone?.id}
        editingDepot={editingDepot}
        form={depotFormData}
        setForm={setDepotFormData}
        onSubmit={handleSaveDepot}
        isSaving={isSavingDepot}
        getMapCenter={getMapCenter}
      />
    </div>
  );
}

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
    name: string;
    code: string;
    campusId: string;
    restZone: StudioRestZoneAnchor;
    stops: StudioStop[];
    distanceKm: number;
    durationMins: number;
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
  const [studioMode, setStudioMode] = useState<"ADD_STOP" | "INSPECT" | "VIEW">("VIEW");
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

  // Dynamically resolve rest zones from database (stops & campuses)
  const dynamicRestZones = useMemo(() => {
    if (availableRestZones && availableRestZones.length > 0) {
      return availableRestZones;
    }
    const derived = deriveRestZonesFromDatabase(stops, campuses, campus.id);
    if (derived.length > 0) return derived;
    // Fallback based on campus coordinates if database has no secondary stops yet
    return [
      {
        id: `depot-staging-${campus.id}`,
        name: `${campus.name} Fleet Staging & Overnight Yard`,
        code: `${campus.code}-DEPOT`,
        latitude: campus.latitude - 0.02,
        longitude: campus.longitude - 0.02,
        landmark: `${campus.name} Perimeter Depot Bay`,
        fleetCapacity: campus.fleetCapacity || 20,
      },
    ];
  }, [availableRestZones, stops, campuses, campus]);

  const [selectedRestZone, setSelectedRestZone] = useState<StudioRestZoneAnchor>(
    () => initialRestZone || dynamicRestZones[0]
  );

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

  // Real-time Metrics
  const [routeMetrics, setRouteMetrics] = useState({ distanceKm: 28, durationMins: 55 });
  const [demandMetrics, setDemandMetrics] = useState({
    total: students.length,
    walkable: Math.round(students.length * 0.8),
    moderate: Math.round(students.length * 0.15),
    underserved: Math.round(students.length * 0.05),
    walkablePercent: 80,
  });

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
      controller.setRestZoneAnchor(selectedRestZone);
      controller.setDemandStudents(students);
      controller.setDemandLayerVisibility(isDemandVisible);
      controller.setDemandScope(demandScope, networkStops);

      const targetRouteId = selectedRouteId || activeRouteId || routes[0]?.id;
      if (targetRouteId) {
        loadRouteIntoStudio(targetRouteId);
      } else {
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
    setSelectedRestZone(prev => ({ ...prev, latitude: lat, longitude: lng }));
    setDepotList(prev => prev.map(d => (d.id === selectedRestZone.id ? { ...d, latitude: lat, longitude: lng } : d)));
    if (inspectedDepot && inspectedDepot.id === selectedRestZone.id) {
      setInspectedDepot(prev => prev ? { ...prev, latitude: lat, longitude: lng } : null);
    }
    // Persist new coordinates to database if it's a real depot entity
    if (selectedRestZone.id && !selectedRestZone.id.startsWith("depot-staging-")) {
      try {
        await fetch("/api/rest-zones", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: selectedRestZone.id,
            latitude: lat,
            longitude: lng,
          }),
        });
      } catch (e) {
        console.warn("Failed to persist moved depot coordinates:", e);
      }
    }
  };

  const handleUpdateInspectedDepot = async (updates: Partial<StudioRestZoneAnchor>) => {
    if (!inspectedDepot) return;
    const updated = { ...inspectedDepot, ...updates };
    setInspectedDepot(updated);
    setSelectedRestZone(prev => (prev.id === updated.id ? updated : prev));
    setDepotList(prev => prev.map(d => (d.id === updated.id ? updated : d)));

    // Persist to database API
    try {
      await fetch("/api/rest-zones", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updated),
      });
    } catch (e) {
      console.warn("Failed to persist updated depot details:", e);
    }
  };

  // Load an existing corridor route from database into the studio map
  const loadRouteIntoStudio = (routeId: string) => {
    const foundRoute = routes.find(r => r.id === routeId);
    if (!foundRoute) return;

    setName(foundRoute.name);
    setCode(foundRoute.code);

    // If route belongs to another campus, switch the campus hub
    if (foundRoute.campusId || foundRoute.originCampusId) {
      const targetCampusId = foundRoute.campusId || foundRoute.originCampusId;
      const matchedCampus = campuses.find(c => c.id === targetCampusId);
      if (matchedCampus && matchedCampus.id !== campus.id && onSelectCampus) {
        onSelectCampus(matchedCampus);
      }
    }

    if (foundRoute.stops && foundRoute.stops.length > 0) {
      // Map stops to StudioStop format
      // Stops without a known position are left out (never placed at made-up coordinates).
      const known = foundRoute.stops
        .map((rs: any) => ({ rs, stopObj: rs.stop || stops.find(s => s.id === rs.stopId) || (Number.isFinite(Number(rs.latitude)) && Number.isFinite(Number(rs.longitude)) && rs.latitude ? { id: rs.stopId, name: rs.name || "Stop", code: rs.code || "", latitude: Number(rs.latitude), longitude: Number(rs.longitude), landmark: "", zoneCode: "" } : null) }))
        .filter((x: any) => x.stopObj);
      const mapped = known.map(({ rs, stopObj }: any, idx: number) => {
        return {
          id: stopObj.id,
          name: stopObj.name,
          code: stopObj.code,
          latitude: stopObj.latitude,
          longitude: stopObj.longitude,
          landmark: stopObj.landmark || "",
          zoneCode: stopObj.zoneCode || "",
          isBusMergeStop: Boolean(stopObj.isBusMergeStop || rs.isBusMergeStop),
          dwellMinutes: 2,
          order: idx + 1,
        };
      });

      // Filter terminal/depot anchors if already in anchor positions
      let intermediates = mapped;
      if (intermediates.length > 1 && (
        intermediates[0].id === campus.id ||
        intermediates[0].name.toLowerCase().includes("terminal") ||
        intermediates[0].name.toLowerCase().includes(campus.name.toLowerCase().slice(0, 4))
      )) {
        intermediates = intermediates.slice(1);
      }

      let targetDepot = selectedRestZone;
      const lastCandidate = intermediates[intermediates.length - 1];
      if (lastCandidate) {
        const matchingDepot = depotList.find(d =>
          d.id === lastCandidate.id ||
          d.id === `depot-${lastCandidate.id}` ||
          (Math.abs(d.latitude - lastCandidate.latitude) < 0.005 && Math.abs(d.longitude - lastCandidate.longitude) < 0.005)
        );
        if (matchingDepot) {
          targetDepot = matchingDepot;
          setSelectedRestZone(matchingDepot);
          if (intermediates.length > 1) {
            intermediates = intermediates.slice(0, -1);
          }
        }
      }

      if (foundRoute.destinationCampusId) {
        const matchingCampusDepot = depotList.find(d =>
          d.id === `depot-${foundRoute.destinationCampusId}` ||
          d.id === foundRoute.destinationCampusId
        );
        if (matchingCampusDepot) {
          targetDepot = matchingCampusDepot;
          setSelectedRestZone(matchingCampusDepot);
        }
      }

      const reordered = intermediates.map((s, i) => ({ ...s, order: i + 1 }));
      setStudioStops(reordered);
      // No stop is selected on load: the Stop panel opens only when the admin taps a stop.
      setInspectedStop(null);

      if (controllerRef.current) {
        if (targetDepot) {
          controllerRef.current.setRestZoneAnchor(targetDepot);
        }
        controllerRef.current.setStops(reordered);
        controllerRef.current.fitRouteBounds();
      }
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
      const draft = stops.slice(0, 2).map((s, idx) => ({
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
      setStudioStops(draft);
      setStudioMode("ADD_STOP");
      if (controllerRef.current) {
        controllerRef.current.setStops(draft);
        controllerRef.current.fitRouteBounds();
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
      toast("Add at least one stop between the campus and the depot.", { tone: "error" });
      return;
    }

    setIsSaving(true);
    try {
      if (onSaveCorridor) {
        await onSaveCorridor({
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
        name={name}
        onNameChange={setName}
        code={code}
        onCodeChange={setCode}
        routeMetrics={routeMetrics}
        studioStops={studioStops}
        inspectedStopId={inspectedStop?.id}
        onInspectStop={(stop) => {
          setInspectedDepot(null);
          setInspectedStop(stop);
        }}
        onMoveUp={handleMoveStopUp}
        onMoveDown={handleMoveStopDown}
        onDeleteStop={handleDeleteStop}
        selectedRestZone={selectedRestZone}
        isDepotInspected={inspectedDepot?.id === selectedRestZone.id}
        onInspectDepot={() => {
          setInspectedStop(null);
          setInspectedDepot(selectedRestZone);
        }}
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

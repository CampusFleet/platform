// @ts-nocheck
"use client";

import React, { useEffect, useRef, useState, useMemo } from "react";
import {
  TransitStudioMapController,
  CatalogStopAnchor,
  StudioCampusAnchor,
  StudioMapMode,
  StudioRestZoneAnchor,
  StudioStop,
} from "@/lib/maps/TransitStudioMapController";
import { Campus, Stop, Student, Route, RouteKind, TransitZone } from "@/lib/types";
import { Button, cn, IconButton, useToast } from "@/components/ui";
import { TransitStudioToolbar } from "./TransitStudioToolbar";
import { TransitStudioHub, type StudioHubView } from "./TransitStudioHub";
import { TransitStudioPipeline } from "./TransitStudioPipeline";
import { DepotInspector, StopInspector } from "./TransitStudioInspectors";
import { TransitStudioDepotManager } from "./TransitStudioDepotManager";
import { useElementHeight, useIsPhone } from "./transitStudioUi";
import { useStudioDepots } from "./useStudioDepots";
import { deriveRestZonesFromDatabase } from "./transitStudioRestZones";
import { networkDemandStops, type DemandScope } from "@/lib/maps/demand-scope";
import {
  buildStopRouteCountMap,
  canonicalizeCorridorForSave,
  detectBacktrackStops,
  distanceMetersBetween,
  filterDepotsForCampus,
  findNearbyCatalogStops,
  isCampusTerminalStop,
  normalizeStudioRouteStops,
  reorderStopToPosition,
  type RouteDirection,
  selectNearestCampusDepot,
  suggestStopOrder,
} from "@/lib/maps/corridor-stops";
import { AlertTriangle, MapPin, X } from "lucide-react";

export { deriveRestZonesFromDatabase };

export interface TransitStudioMapProps {
  campus: Campus;
  campuses: Campus[];
  routes?: Route[];
  selectedRouteId?: string | null;
  onSelectRoute?: (routeId: string | null) => void;
  onSelectCampus?: (campus: Campus) => void;
  stops: Stop[];
  transitZones?: TransitZone[];
  students: Student[];
  availableRestZones?: StudioRestZoneAnchor[];
  initialRestZone?: StudioRestZoneAnchor;
  initialStops?: StudioStop[];
  routeName?: string;
  routeCode?: string;
  onSaveCorridor?: (data: {
    routeId: string | null;
    routeKind: RouteKind;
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
  transitZones = [],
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
  const [studioMode, setStudioMode] = useState<StudioMapMode>("VIEW");
  const [showCatalogStops, setShowCatalogStops] = useState(false);
  const [autoSequence, setAutoSequence] = useState(false);
  const [reorderPrefixIds, setReorderPrefixIds] = useState<string[]>([]);
  const [pendingRoadTap, setPendingRoadTap] = useState<{
    lat: number;
    lng: number;
    nearby: CatalogStopAnchor;
    distanceMeters: number;
  } | null>(null);
  const [showDepotLeg, setShowDepotLeg] = useState(true);
  const [isDemandVisible, setIsDemandVisible] = useState(true);
  const [demandScope, setDemandScope] = useState<DemandScope>("ROUTE");
  // Stops of every route of this campus, used by the Students "All routes" scope.
  const networkStops = useMemo(() => networkDemandStops(routes, campus.id, stops), [routes, campus.id, stops]);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  // Minimization toggles for HUD elements - all points can minimize to a button and toggle
  const [isHubExpanded, setIsHubExpanded] = useState(false);
  const [hubView, setHubView] = useState<StudioHubView>("LIST");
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
  const [routeKind, setRouteKind] = useState<RouteKind>("COMMUTER");
  const [routeDirection, setRouteDirection] = useState<RouteDirection>("HOME_TO_CAMPUS");

  // Only real depots belonging strictly to this campus (never synthetic fallback depots or other campuses' depots).
  const dynamicRestZones = useMemo(() => {
    const source = availableRestZones && availableRestZones.length > 0 ? availableRestZones : [];
    return filterDepotsForCampus(source, campus.id);
  }, [availableRestZones, campus.id]);

  const [depotLockedByUser, setDepotLockedByUser] = useState<boolean>(() => Boolean(initialRestZone && initialRestZone.campusId === campus.id));
  const [selectedRestZone, setSelectedRestZone] = useState<StudioRestZoneAnchor | null>(() => {
    if (initialRestZone && initialRestZone.campusId === campus.id) return initialRestZone;
    return selectNearestCampusDepot([], "HOME_TO_CAMPUS", dynamicRestZones, campus.id);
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
  const studioStopsRef = useRef<StudioStop[]>(studioStops);
  studioStopsRef.current = studioStops;
  const studioModeRef = useRef<StudioMapMode>(studioMode);
  studioModeRef.current = studioMode;
  const autoSequenceRef = useRef<boolean>(autoSequence);
  autoSequenceRef.current = autoSequence;
  const directionRef = useRef<RouteDirection>(routeDirection);
  directionRef.current = routeDirection;
  const reorderPrefixRef = useRef<string[]>(reorderPrefixIds);
  reorderPrefixRef.current = reorderPrefixIds;

  const stopRouteCounts = useMemo(() => buildStopRouteCountMap(routes), [routes]);
  const campusZones = useMemo(
    () => (transitZones || []).filter((z) => (!z.campusId || z.campusId === campus.id) && z.isActive !== false),
    [transitZones, campus.id]
  );
  const campusZonesRef = useRef<TransitZone[]>(campusZones);
  campusZonesRef.current = campusZones;

  const campusCatalogStops = useMemo<CatalogStopAnchor[]>(() => {
    return (stops || [])
      .filter((s) => (!s.campusId || s.campusId === campus.id) && !isCampusTerminalStop(s, campus))
      .map((s) => ({
        id: s.id,
        name: s.name,
        code: s.code,
        latitude: Number(s.latitude),
        longitude: Number(s.longitude),
        landmark: s.landmark || "",
        zoneId: s.zoneId,
        zoneCode: s.zoneCode || undefined,
        isBusMergeStop: Boolean(s.isBusMergeStop),
        routeCount: stopRouteCounts.get(s.id) || 0,
      }))
      .sort((a, b) => (b.routeCount || 0) - (a.routeCount || 0) || a.name.localeCompare(b.name));
  }, [stops, campus, stopRouteCounts]);

  const campusCatalogStopsRef = useRef<CatalogStopAnchor[]>(campusCatalogStops);
  campusCatalogStopsRef.current = campusCatalogStops;

  const createDraftStopAt = async (lat: number, lng: number, inheritedZoneId?: string, inheritedZoneCode?: string) => {
    const currentCount = studioStopsRef.current.length;
    let stopName = `Stop #${currentCount + 1}`;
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

    // Infer zone from nearest existing stop if not explicitly inherited, else fall back cleanly to first campus zone.
    let resolvedZoneId = inheritedZoneId;
    let resolvedZoneCode = inheritedZoneCode;
    if (!resolvedZoneCode && campusCatalogStopsRef.current.length > 0) {
      let bestDist = Infinity;
      for (const cs of campusCatalogStopsRef.current) {
        const d = distanceMetersBetween({ latitude: lat, longitude: lng }, cs);
        if (d < bestDist && cs.zoneCode) {
          bestDist = d;
          resolvedZoneId = cs.zoneId;
          resolvedZoneCode = cs.zoneCode;
        }
      }
    }
    if (!resolvedZoneCode && campusZonesRef.current.length > 0) {
      resolvedZoneId = campusZonesRef.current[0].id;
      resolvedZoneCode = campusZonesRef.current[0].code;
    }

    const latestOrder = studioStopsRef.current.length + 1;
    const newStop: StudioStop = {
      id: `studio-stop-${Date.now()}`,
      name: stopName,
      code: `ST-${100 + latestOrder}`,
      latitude: lat,
      longitude: lng,
      landmark,
      zoneId: resolvedZoneId,
      zoneCode: resolvedZoneCode || "ZONE_A",
      isBusMergeStop: false,
      dwellMinutes: 2,
      order: latestOrder,
    };

    setPendingRoadTap(null);
    setIsHubExpanded(false);
    setStudioStops((prev) => {
      const next = [...prev, { ...newStop, order: prev.length + 1 }];
      return autoSequenceRef.current
        ? suggestStopOrder(next, campus, directionRef.current, selectedRestZoneRef.current)
        : next;
    });
    setInspectedDepot(null);
    setInspectedStop(newStop);
  };

  const addCatalogStopToCorridor = (cs: CatalogStopAnchor) => {
    const cur = studioStopsRef.current;
    if (cur.some((s) => s.id === cs.id)) {
      toast(`${cs.name} is already in this corridor.`);
      setPendingRoadTap(null);
      return;
    }
    const nextOrder = cur.length + 1;
    const appended: StudioStop = {
      id: cs.id,
      name: cs.name,
      code: cs.code,
      latitude: cs.latitude,
      longitude: cs.longitude,
      landmark: cs.landmark || "",
      zoneId: cs.zoneId,
      zoneCode: cs.zoneCode || "ZONE_A",
      isBusMergeStop: Boolean(cs.isBusMergeStop),
      dwellMinutes: 2,
      order: nextOrder,
    };
    setPendingRoadTap(null);
    setIsHubExpanded(false);
    setStudioStops((prev) => {
      if (prev.some((s) => s.id === cs.id)) return prev;
      const next = [...prev, { ...appended, order: prev.length + 1 }];
      return autoSequenceRef.current
        ? suggestStopOrder(next, campus, directionRef.current, selectedRestZoneRef.current)
        : next;
    });
    toast(`Added ${cs.name}${autoSequenceRef.current ? " (auto-ordered along road)" : ` as Stop #${nextOrder}`}`);
  };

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
        if (studioModeRef.current === "REORDER_CLICK") {
          const curStops = studioStopsRef.current;
          const prevPrefix = reorderPrefixRef.current;
          const nextPrefix = prevPrefix.includes(stop.id) ? prevPrefix : [...prevPrefix, stop.id];
          const prefixSet = new Set(nextPrefix);
          const orderedIds = [
            ...nextPrefix,
            ...curStops.filter((s) => !prefixSet.has(s.id)).map((s) => s.id),
          ];
          const byId = new Map(curStops.map((s) => [s.id, s]));
          const reordered = orderedIds
            .map((id, i) => {
              const found = byId.get(id);
              return found ? { ...found, order: i + 1 } : null;
            })
            .filter(Boolean) as StudioStop[];
          setAutoSequence(false);
          setStudioStops(reordered);
          if (nextPrefix.length >= curStops.length) {
            setReorderPrefixIds([]);
            setStudioMode("VIEW");
            toast(`Stops numbered 1–${curStops.length}.`);
          } else {
            setReorderPrefixIds(nextPrefix);
          }
          return;
        }
        setInspectedDepot(null);
        setInspectedStop(stop);
      },
      onCatalogStopClick: (catalogStop) => {
        addCatalogStopToCorridor(catalogStop);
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
        setIsHubExpanded(false);
        const excluded = new Set(studioStopsRef.current.map((s) => s.id));
        const nearby = findNearbyCatalogStops(
          { latitude: lat, longitude: lng },
          campusCatalogStopsRef.current,
          excluded,
          250
        );
        if (nearby.length > 0) {
          setPendingRoadTap({
            lat,
            lng,
            nearby: nearby[0].stop,
            distanceMeters: nearby[0].distanceMeters,
          });
          return;
        }
        await createDraftStopAt(lat, lng);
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
      controller.setCatalogStops(campusCatalogStopsRef.current, showCatalogStops);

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

  // Sync Studio Mode (ADD_STOP / REORDER_CLICK / EDIT_PINS / VIEW)
  useEffect(() => {
    if (controllerRef.current) {
      controllerRef.current.setStudioMode(studioMode);
    }
    if (studioMode === "ADD_STOP") {
      setShowCatalogStops(true);
    }
  }, [studioMode]);

  // Sync Catalog Stops & Toggle Visibility
  useEffect(() => {
    if (controllerRef.current) {
      controllerRef.current.setCatalogStops(campusCatalogStops, showCatalogStops);
    }
  }, [campusCatalogStops, showCatalogStops]);

  // Stop Reordering Handlers
  const handleMoveStopUp = (index: number) => {
    if (index <= 0) return;
    setAutoSequence(false);
    const next = [...studioStops];
    const temp = next[index];
    next[index] = next[index - 1];
    next[index - 1] = temp;
    next.forEach((s, i) => { s.order = i + 1; });
    setStudioStops(next);
  };

  const handleMoveStopDown = (index: number) => {
    if (index >= studioStops.length - 1) return;
    setAutoSequence(false);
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

    // If this is an existing database stop, persist to database API immediately with revert on failure
    if (stop.id && !stop.id.startsWith("studio-stop-")) {
      try {
        const res = await fetch(`/api/stops/${encodeURIComponent(stop.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isBusMergeStop: nextState }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || err.message || "Failed to update merge stop.");
        }
      } catch (e: any) {
        setInspectedStop(stop);
        setStudioStops((prev) => prev.map((s) => (s.id === stop.id ? stop : s)));
        toast(e?.message || "Could not update merge stop.", { tone: "error" });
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
    const kind: RouteKind = foundRoute.routeKind === "INTER_CAMPUS" ? "INTER_CAMPUS" : "COMMUTER";
    const previewDir: RouteDirection = kind === "INTER_CAMPUS" ? "CAMPUS_TO_CAMPUS" : "HOME_TO_CAMPUS";
    setRouteKind(kind);
    setRouteDirection(previewDir);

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

    const hasSavedDepot = Boolean(matchedDepot);
    const resolvedDepot =
      kind === "INTER_CAMPUS"
        ? null
        : matchedDepot || selectNearestCampusDepot(reordered, previewDir, campusDepots, campus.id);

    setStudioStops(reordered);
    setDepotLockedByUser(hasSavedDepot);
    setSelectedRestZone(resolvedDepot);
    // No stop is selected on load: the Stop panel opens only when the admin taps a stop.
    setInspectedStop(null);
    setInspectedDepot(null);
    setRouteMetrics({ distanceKm: null, durationMins: null });

    if (controllerRef.current) {
      controllerRef.current.setRouteDirection(previewDir);
      controllerRef.current.setRestZoneAnchor(resolvedDepot);
      controllerRef.current.setStops(reordered);
      controllerRef.current.fitRouteBounds();
    }
  };

  // Automatically pick the nearest active campus depot to the outer stop unless the admin manually overrode it.
  useEffect(() => {
    if (routeKind === "INTER_CAMPUS") {
      if (selectedRestZone !== null) setSelectedRestZone(null);
      return;
    }
    if (depotLockedByUser) return;
    const autoDepot = selectNearestCampusDepot(studioStops, routeDirection, depotList, campus.id);
    if ((autoDepot?.id ?? null) !== (selectedRestZone?.id ?? null)) {
      setSelectedRestZone(autoDepot);
    }
  }, [studioStops, routeDirection, routeKind, depotLockedByUser, depotList, campus.id, selectedRestZone?.id]);

  // Synchronize when external selectedRouteId prop changes or routes change
  useEffect(() => {
    if (selectedRouteId) {
      setActiveRouteId(selectedRouteId);
      loadRouteIntoStudio(selectedRouteId);
    }
  }, [selectedRouteId, routes.length]);

  // Route selector dropdown handler
  const handleSelectRoute = (val: string, opts?: { keepOpen?: boolean }) => {
    if (val === "__NEW__") {
      const autoDepot = selectNearestCampusDepot([], "HOME_TO_CAMPUS", depotList, campus.id);
      setActiveRouteId(null);
      if (onSelectRoute) onSelectRoute(null);
      setName(`New Corridor ${routes.length + 1}`);
      setCode(`CR-${100 + routes.length + 1}`);
      setRouteKind("COMMUTER");
      setRouteDirection("HOME_TO_CAMPUS");
      setDepotLockedByUser(false);
      setSelectedRestZone(autoDepot);
      setRouteMetrics({ distanceKm: null, durationMins: null });
      setStudioStops([]);
      setAutoSequence(true);
      setShowCatalogStops(true);
      setHubView("LIST");
      if (!opts?.keepOpen) setIsHubExpanded(false);
      setIsSidebarOpen(true);
      setStudioMode("ADD_STOP");
      if (controllerRef.current) {
        controllerRef.current.setRouteDirection("HOME_TO_CAMPUS");
        controllerRef.current.setRestZoneAnchor(autoDepot);
        controllerRef.current.setStops([]);
        controllerRef.current.setCatalogStopsVisible(true);
      }
    } else {
      setActiveRouteId(val);
      setAutoSequence(false);
      if (!opts?.keepOpen) setIsHubExpanded(false);
      if (onSelectRoute) onSelectRoute(val);
      loadRouteIntoStudio(val);
    }
  };

  const handleOpenCorridorsList = () => {
    setHubView("LIST");
    setIsHubExpanded(true);
  };

  const handleOpenRouteSettings = (routeId: string | null) => {
    setIsSidebarOpen(false);
    if (routeId && routeId !== activeRouteId) {
      handleSelectRoute(routeId, { keepOpen: true });
    }
    setHubView("SETTINGS");
    setIsHubExpanded(true);
  };

  const handleRouteKindChange = (nextKind: RouteKind) => {
    setRouteKind(nextKind);
    if (nextKind === "INTER_CAMPUS") {
      setRouteDirection("CAMPUS_TO_CAMPUS");
      setSelectedRestZone(null);
      return;
    }
    setDepotLockedByUser(false);
    handleDirectionChange("HOME_TO_CAMPUS");
  };

  const handleDirectionChange = (nextDir: RouteDirection) => {
    const flipping =
      (routeDirection === "HOME_TO_CAMPUS" && nextDir === "CAMPUS_TO_HOME") ||
      (routeDirection === "CAMPUS_TO_HOME" && nextDir === "HOME_TO_CAMPUS");
    setRouteDirection(nextDir);
    if (flipping && studioStops.length >= 2) {
      setStudioStops((prev) =>
        autoSequence
          ? suggestStopOrder(prev, campus, nextDir, selectedRestZone)
          : [...prev].reverse().map((s, idx) => ({ ...s, order: idx + 1 }))
      );
    }
  };

  // Reverse Route
  const handleReverseRoute = () => {
    setAutoSequence(false);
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
        const { routeKind: savedKind, stops: canonicalStops } = canonicalizeCorridorForSave(
          studioStops,
          routeDirection,
          routeKind
        );
        await onSaveCorridor({
          routeId: activeRouteId,
          routeKind: savedKind,
          name,
          code,
          campusId: campus.id,
          restZone: savedKind === "INTER_CAMPUS" ? null : selectedRestZone,
          stops: canonicalStops,
          distanceKm: routeMetrics.distanceKm,
          durationMins: routeMetrics.durationMins,
        });
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleFixStopOrder = () => {
    setStudioStops((prev) => suggestStopOrder(prev, campus, routeDirection, selectedRestZone));
    toast("Stop order optimized along corridor path.");
  };

  const handleToggleReorderClick = () => {
    if (studioMode === "REORDER_CLICK") {
      setReorderPrefixIds([]);
      setStudioMode("VIEW");
    } else {
      setInspectedStop(null);
      setInspectedDepot(null);
      setPendingRoadTap(null);
      setReorderPrefixIds([]);
      setStudioMode("REORDER_CLICK");
    }
  };

  const handleReorderStopToPosition = (stopId: string, nextOrder: number) => {
    setAutoSequence(false);
    setStudioStops((prev) => {
      const next = reorderStopToPosition(prev, stopId, nextOrder);
      const updated = next.find((s) => s.id === stopId);
      if (updated) setInspectedStop(updated);
      return next;
    });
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
            view={hubView}
            onBackToList={() => setHubView("LIST")}
            onOpenRouteSettings={handleOpenRouteSettings}
            onClose={() => setIsHubExpanded(false)}
            campus={campus}
            routeKind={routeKind}
            onRouteKindChange={handleRouteKindChange}
            previewDirection={routeDirection}
            onPreviewDirectionChange={handleDirectionChange}
            routes={routes}
            activeRouteId={activeRouteId}
            onSelectRoute={handleSelectRoute}
            name={name}
            onNameChange={setName}
            code={code}
            onCodeChange={setCode}
            depotList={depotList}
            selectedRestZone={selectedRestZone}
            isDepotAutoSelected={!depotLockedByUser && routeKind !== "INTER_CAMPUS" && Boolean(selectedRestZone)}
            onSelectRestZone={(rz) => {
              setDepotLockedByUser(true);
              setSelectedRestZone(rz);
            }}
            onResetAutoDepot={() => {
              setDepotLockedByUser(false);
              setSelectedRestZone(selectNearestCampusDepot(studioStops, routeDirection, depotList, campus.id));
            }}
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
        onOpenCorridors={handleOpenCorridorsList}
        routeCount={routes.length}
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
        showCatalogStops={showCatalogStops}
        setShowCatalogStops={setShowCatalogStops}
        reorderNextNumber={reorderPrefixIds.length + 1}
        onToggleReorderClick={handleToggleReorderClick}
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
        routeKind={routeKind}
        direction={routeDirection}
        onDirectionChange={handleDirectionChange}
        name={name}
        onNameChange={setName}
        code={code}
        onCodeChange={setCode}
        routeMetrics={routeMetrics}
        studioStops={studioStops}
        catalogStops={campusCatalogStops}
        onAddCatalogStop={addCatalogStopToCorridor}
        backtrackWarnings={backtrackWarnings}
        onFixStopOrder={handleFixStopOrder}
        studioMode={studioMode}
        onToggleReorderClick={handleToggleReorderClick}
        reorderNextNumber={reorderPrefixIds.length + 1}
        inspectedStopId={inspectedStop?.id}
        onInspectStop={(stop) => {
          setInspectedDepot(null);
          setInspectedStop(stop);
        }}
        onMoveUp={handleMoveStopUp}
        onMoveDown={handleMoveStopDown}
        onDeleteStop={handleDeleteStop}
        selectedRestZone={selectedRestZone}
        isDepotAutoSelected={!depotLockedByUser && routeKind !== "INTER_CAMPUS" && Boolean(selectedRestZone)}
        isDepotInspected={Boolean(selectedRestZone && inspectedDepot?.id === selectedRestZone.id)}
        onInspectDepot={() => {
          if (!selectedRestZone) return;
          setInspectedStop(null);
          setInspectedDepot(selectedRestZone);
        }}
        onManageDepots={openDepotManager}
        onOpenSettings={() => handleOpenRouteSettings(activeRouteId)}
      />

      {studioMode !== "REORDER_CLICK" && backtrackWarnings.length > 0 && !isHubExpanded && (
        <div
          style={{ top: (dockHeight || 44) + 14 }}
          className="absolute right-3 z-30 max-w-[calc(100vw-1.5rem)] rounded-2xl bg-card border border-warning/60 shadow-lg px-3 py-2 flex flex-wrap items-center gap-2"
        >
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
            <AlertTriangle aria-hidden className="w-4 h-4 text-warning shrink-0" />
            Stops loop back ~{backtrackWarnings[0].jumpKm} km
          </span>
          <Button variant="secondary" onClick={handleReverseRoute}>Reverse</Button>
          <Button variant="primary" onClick={handleFixStopOrder}>Optimize order</Button>
        </div>
      )}

      {studioMode === "REORDER_CLICK" && (
        <div
          style={{ top: (dockHeight || 44) + 20 }}
          className="absolute left-1/2 -translate-x-1/2 z-30 max-w-[calc(100vw-2rem)] rounded-2xl bg-card border border-primary/50 shadow-lg px-4 py-2 flex items-center gap-3"
        >
          <span className="text-xs sm:text-sm font-medium text-foreground">
            Click stop pins on the map in travel order · Next: <strong className="text-primary">#{reorderPrefixIds.length + 1}</strong> of {studioStops.length}
          </span>
          <Button variant="primary" onClick={handleToggleReorderClick}>Done</Button>
        </div>
      )}

      {pendingRoadTap && (
        <div className="absolute inset-x-3 bottom-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 z-30 sm:w-[28rem] max-w-[calc(100vw-1.5rem)] rounded-2xl bg-card border border-border shadow-lg p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <MapPin aria-hidden className="w-5 h-5 text-primary shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">Old stop already on this road</p>
                <p className="text-xs text-muted-foreground">
                  <strong className="text-foreground">{pendingRoadTap.nearby.name}</strong> is {pendingRoadTap.distanceMeters} m away
                  {pendingRoadTap.nearby.routeCount ? ` (used on ${pendingRoadTap.nearby.routeCount} route${pendingRoadTap.nearby.routeCount === 1 ? "" : "s"})` : ""}.
                </p>
              </div>
            </div>
            <IconButton label="Cancel" icon={<X className="w-4 h-4" />} onClick={() => setPendingRoadTap(null)} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              className="flex-1"
              onClick={() => addCatalogStopToCorridor(pendingRoadTap.nearby)}
            >
              Use old stop (#{studioStops.length + 1})
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                void createDraftStopAt(
                  pendingRoadTap.lat,
                  pendingRoadTap.lng,
                  pendingRoadTap.nearby.zoneId,
                  pendingRoadTap.nearby.zoneCode
                )
              }
            >
              Create new pin
            </Button>
          </div>
        </div>
      )}

      {inspectedStop && (
        <StopInspector
          stop={inspectedStop}
          totalStops={studioStops.length}
          zones={campusZones}
          sharedRouteCount={stopRouteCounts.get(inspectedStop.id) || 0}
          onChange={handleUpdateInspectedStop}
          onReorder={handleReorderStopToPosition}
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

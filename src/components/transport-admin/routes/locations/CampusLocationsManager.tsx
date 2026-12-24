"use client";


import React, { useEffect, useState, useMemo } from "react";
import { store } from "@/lib/client-store";
import dynamic from "next/dynamic";
import { Route, RouteKind, Stop, Bus, Campus } from "@/lib/types";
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

import { Building2, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { Badge, Button, Card, EmptyState, IconButton, PageHeader, useConfirm, useToast } from "@/components/ui";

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
import { FleetAreasPanel } from "./FleetAreasPanel";
import { guideHref } from "@/lib/guides/guide-href";

export default function CampusLocationsManager() {
  const { routes, stops, buses, trips, campuses, selectedRouteId, setSelectedRouteId, showToast } = useRoutesContext();
  const toast = useToast();
  const confirmDialog = useConfirm();


  // Campuses are added and edited in the super-admin / admin portals; this page lists them and their stops.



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

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12">
      <PageHeader
        title="Campus locations"
        description="Your campuses and bus depots."
        info={{ text: "A super admin adds campuses. Administrators edit their details.", href: guideHref("transport_admin") }}
      />

      {campuses.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Building2 className="w-6 h-6" />}
            title="No campuses yet"
          >
            You have no campus yet. Ask your administrator to assign your campus on Accounts and roles.
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {campuses.map((campus) => (
            <li key={campus.id} className="min-w-0">
              <Card className="h-full flex flex-col justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <div aria-hidden className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 bg-brand-50 dark:bg-brand-950/60 text-primary">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge tone={campus.isActive !== false ? "green" : "red"}>{campus.isActive !== false ? "Active" : "Inactive"}</Badge>
                    </div>
                    <h2 className="text-base font-semibold text-foreground mt-1 truncate">{campus.name}</h2>
                    <p className="text-xs text-muted-foreground truncate">{campus.address || campus.landmark || "Address not set"}</p>
                  </div>
                </div>

                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { label: "Code", value: <span className="font-mono">{campus.code}</span> },
                    { label: "GPS", value: <span className="font-mono tabular-nums">{campus.latitude.toFixed(4)}°N</span> },
                    { label: "Fleet", value: campus.fleetCapacity != null ? `${campus.fleetCapacity} buses` : "Not set" },
                    { label: "Bays", value: campus.parkingBays != null ? `${campus.parkingBays} bays` : "Not set" },
                    { label: "Geofence", value: campus.geofenceRadiusMeters != null ? `${campus.geofenceRadiusMeters} m` : "Not set" },
                    { label: "Landmark", value: campus.landmark || "—", wide: true },
                  ].map((f) => (
                    <div key={f.label} className={`p-2.5 rounded-xl bg-subtle min-w-0 ${(f as any).wide ? "col-span-2 sm:col-span-3" : ""}`}>
                      <dt className="text-xs text-muted-foreground">{f.label}</dt>
                      <dd className="text-sm font-medium text-foreground truncate">{f.value}</dd>
                    </div>
                  ))}
                </dl>

              </Card>
            </li>
          ))}
        </ul>
      )}

      <FleetAreasPanel />
    </div>
  );
}

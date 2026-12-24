"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Building2, Plus } from "lucide-react";
import TransitStudioMap from "@/components/maps/TransitStudioMap";
import { Button, Card, EmptyState, PageHeader, useConfirm, useToast } from "@/components/ui";
import { distanceMetersBetween, resolveCampusTerminalStop } from "@/lib/maps/corridor-stops";
import type { SuperAdminInterCampusRoutesData } from "@/lib/super-admin/routes";
import type { RouteKind } from "@/lib/types";

export default function SuperAdminInterCampusRoutesView({ initialData }: { initialData: SuperAdminInterCampusRoutesData }) {
  const [data, setData] = useState<SuperAdminInterCampusRoutesData>(initialData);
  const [selectedRouteId, setSelectedRouteId] = useState<string>(() => initialData.routes[0]?.id || "");
  const [createSignal, setCreateSignal] = useState(0);
  const toast = useToast();
  const confirmDialog = useConfirm();

  const existingStopMap = useMemo(() => new Map(data.stops.map((s) => [s.id, s])), [data.stops]);

  const refresh = async () => {
    const res = await fetch("/api/super-admin/routes", { cache: "no-store" });
    const json = await res.json().catch(() => null);
    if (res.ok && json?.success) {
      setData({
        campuses: json.campuses || [],
        routes: json.routes || [],
        stops: json.stops || [],
        transitZones: json.transitZones || [],
      });
    }
  };

  const handleSaveCorridor = async (payload: {
    routeId: string | null;
    routeKind: RouteKind;
    name: string;
    code: string;
    campusId: string;
    originCampusId?: string;
    destinationCampusId?: string;
    stops: any[];
    distanceKm: number | null;
    durationMins: number | null;
  }) => {
    const originCampus = data.campuses.find((c) => c.id === (payload.originCampusId || payload.campusId));
    const destCampus = data.campuses.find((c) => c.id === payload.destinationCampusId);
    if (!originCampus || !destCampus || originCampus.id === destCampus.id) {
      toast("Choose different origin and destination campuses.", { tone: "error" });
      return;
    }

    try {
      const originTerminalInfo = resolveCampusTerminalStop(originCampus, data.stops);
      const destTerminalInfo = resolveCampusTerminalStop(destCampus, data.stops);
      const newStops: Array<Record<string, unknown>> = [];
      const stopUpdates: Array<Record<string, unknown>> = [];

      if (originTerminalInfo.isDraft) {
        newStops.push({
          tempId: originTerminalInfo.stop.id,
          name: originTerminalInfo.stop.name,
          code: originTerminalInfo.stop.code,
          latitude: originTerminalInfo.stop.latitude,
          longitude: originTerminalInfo.stop.longitude,
          landmark: originTerminalInfo.stop.landmark || "",
          geofenceRadiusMeters: originTerminalInfo.stop.geofenceRadiusMeters || 100,
          campusId: originCampus.id,
          zoneCode: originTerminalInfo.stop.zoneCode || "ZONE_B",
          isBusMergeStop: false,
        });
      }
      if (destTerminalInfo.isDraft) {
        newStops.push({
          tempId: destTerminalInfo.stop.id,
          name: destTerminalInfo.stop.name,
          code: destTerminalInfo.stop.code,
          latitude: destTerminalInfo.stop.latitude,
          longitude: destTerminalInfo.stop.longitude,
          landmark: destTerminalInfo.stop.landmark || "",
          geofenceRadiusMeters: destTerminalInfo.stop.geofenceRadiusMeters || 100,
          campusId: destCampus.id,
          zoneCode: destTerminalInfo.stop.zoneCode || "ZONE_B",
          isBusMergeStop: false,
        });
      }

      for (const s of payload.stops) {
        if (s.id.startsWith("studio-stop-")) {
          const dOrigin = distanceMetersBetween(s, originCampus);
          const dDest = distanceMetersBetween(s, destCampus);
          const nearestCampusId = dDest < dOrigin ? destCampus.id : originCampus.id;
          newStops.push({
            tempId: s.id,
            name: s.name,
            code: s.code,
            latitude: s.latitude,
            longitude: s.longitude,
            landmark: s.landmark || "",
            geofenceRadiusMeters: 80,
            campusId: nearestCampusId,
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
                campusId: orig.campusId || originCampus.id,
                ...(s.zoneId ? { zoneId: s.zoneId } : {}),
                ...(s.zoneCode ? { zoneCode: s.zoneCode } : {}),
                isBusMergeStop: Boolean(s.isBusMergeStop),
              });
            }
          }
        }
      }

      const terminalIds = new Set([originTerminalInfo.stop.id, destTerminalInfo.stop.id]);
      const intermediateStops = payload.stops.filter((s) => !terminalIds.has(s.id));
      const allOrderedStops = [
        { id: originTerminalInfo.stop.id, dwellMinutes: 2 },
        ...intermediateStops.map((s) => ({ id: s.id, dwellMinutes: Number(s.dwellMinutes) > 0 ? Number(s.dwellMinutes) : 2 })),
        { id: destTerminalInfo.stop.id, dwellMinutes: 2 },
      ];
      const totalCount = Math.max(1, allOrderedStops.length - 1);
      const formattedStops = allOrderedStops.map((s, idx) => ({
        stopId: s.id,
        stopOrder: idx + 1,
        arrivalOffsetMinutes: payload.durationMins != null ? Math.round((idx / totalCount) * payload.durationMins) : idx * 15,
        bufferTimeMinutes: s.dwellMinutes,
      }));

      const res = await fetch("/api/super-admin/routes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(payload.routeId ? { id: payload.routeId } : {}),
          name: payload.name,
          code: payload.code,
          description: `${originCampus.name} to ${destCampus.name}`,
          routeKind: "INTER_CAMPUS",
          campusId: originCampus.id,
          originCampusId: originCampus.id,
          destinationCampusId: destCampus.id,
          restZoneId: null,
          color: "#2563EB",
          totalDistanceKm: payload.distanceKm ?? 0,
          estimatedDurationMins: payload.durationMins ?? 0,
          isActive: true,
          stops: formattedStops,
          ...(newStops.length > 0 ? { newStops } : {}),
          ...(stopUpdates.length > 0 ? { stopUpdates } : {}),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Could not save inter-campus route.");
      }
      await refresh();
      setSelectedRouteId(json.id || payload.routeId || "");
      toast(payload.routeId ? `Inter-campus route "${payload.name}" updated` : `Inter-campus route "${payload.name}" created`);
    } catch (e: any) {
      toast(e?.message || "Could not save inter-campus route.", { tone: "error" });
    }
  };

  const handleDeleteCorridor = async (routeId: string) => {
    const target = data.routes.find((r) => r.id === routeId);
    const ok = await confirmDialog({
      title: `Delete "${target?.name || "route"}"?`,
      message: "Future trips on this route must be cancelled first. Routes with past trips are deactivated instead.",
      confirmLabel: "Delete route",
      destructive: true,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/super-admin/routes?id=${encodeURIComponent(routeId)}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Could not delete inter-campus route.");
      }
      await refresh();
      if (selectedRouteId === routeId) setSelectedRouteId("");
      toast(json.deactivated ? `Inter-campus route "${target?.name || ""}" switched off` : `Inter-campus route "${target?.name || ""}" deleted`);
    } catch (e: any) {
      toast(e?.message || "Could not delete inter-campus route.", { tone: "error" });
    }
  };

  const primaryCampus = data.campuses[0] || null;

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12">
      <PageHeader
        title="Inter-campus routes"
        description="Create and manage shuttle corridors connecting your campuses on the map."
        actions={
          data.campuses.length >= 2 ? (
            <Button onClick={() => setCreateSignal((n) => n + 1)}>
              <Plus aria-hidden className="w-4 h-4" />
              Create route
            </Button>
          ) : undefined
        }
      />

      {data.campuses.length < 2 || !primaryCampus ? (
        <Card>
          <EmptyState
            icon={<Building2 className="w-6 h-6" />}
            title="Need at least two campuses"
            action={
              <Link
                href="/super-admin/campuses"
                className="inline-flex items-center h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle"
              >
                Go to campuses
              </Link>
            }
          >
            Add at least two campuses before creating an inter-campus route.
          </EmptyState>
        </Card>
      ) : (
        <section aria-labelledby="super-admin-studio-title" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 id="super-admin-studio-title" className="text-base font-semibold text-foreground">
              Campus ⇄ Campus map
            </h2>
            <p className="text-xs text-muted-foreground">Road-snapped shuttle corridors between campuses</p>
          </div>
          <TransitStudioMap
            studioRole="super_admin"
            campus={primaryCampus}
            campuses={data.campuses}
            routes={data.routes}
            selectedRouteId={selectedRouteId}
            onSelectRoute={(id) => setSelectedRouteId(id || "")}
            createSignal={createSignal}
            stops={data.stops}
            transitZones={data.transitZones}
            students={[]}
            availableRestZones={[]}
            onSaveCorridor={handleSaveCorridor}
            onDeleteCorridor={handleDeleteCorridor}
          />
        </section>
      )}
    </div>
  );
}

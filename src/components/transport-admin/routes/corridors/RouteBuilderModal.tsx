// @ts-nocheck
"use client";

import React from "react";
import { ArrowDown, ArrowUp, Building2, Check, GitBranch, MapPin, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import dynamic from "next/dynamic";
import { Button, Field, IconButton, Input, Select, Sheet, cn } from "@/components/ui";

const CampusFleetMap = dynamic(() => import("@/components/maps/CampusFleetMap"), {
  ssr: false,
  loading: () => (
    <div role="status" className="w-full h-80 rounded-2xl bg-subtle flex items-center justify-center text-sm text-muted-foreground">
      Loading map…
    </div>
  ),
});

const ROUTE_COLORS = [
  { value: "#2563EB", name: "Blue" },
  { value: "#059669", name: "Green" },
  { value: "#7C3AED", name: "Violet" },
  { value: "#EA580C", name: "Orange" },
  { value: "#E11D48", name: "Red" },
  { value: "#0891B2", name: "Cyan" },
];

/** Search + list to insert an intermediate stop at a gap. Same handlers as before. */
function StopPicker({ label, stops, search, setSearch, onPick, onClose }: any) {
  return (
    <div className="p-3 bg-card border-2 border-primary rounded-xl shadow-sm space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-foreground">{label}</p>
        <IconButton size="sm" label="Close stop picker" icon={<X className="w-4 h-4" />} onClick={onClose} />
      </div>
      <Field label="Search stops">
        <div className="relative">
          <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" autoComplete="off" placeholder="Stop name" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" autoFocus />
        </div>
      </Field>
      <ul className="max-h-48 overflow-y-auto space-y-1">
        {stops.length > 0 ? (
          stops.map((st: any) => (
            <li key={st.id}>
              <button
                type="button"
                onClick={() => onPick(st.id)}
                className="w-full min-h-11 text-left px-3 py-2 hover:bg-subtle rounded-lg text-sm flex items-center justify-between gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="min-w-0 truncate text-foreground">
                  {st.name} <span className="font-mono text-xs text-muted-foreground">({st.code})</span>
                </span>
                <span className="text-xs font-medium text-primary shrink-0">Insert</span>
              </button>
            </li>
          ))
        ) : (
          <li className="p-3 text-center text-sm text-muted-foreground">No unused stops match.</li>
        )}
      </ul>
    </div>
  );
}

/** `tour` sets data-tour on the button (coach-mark anchor, src/lib/tours/transport-admin.ts). */
function GapButton({ onClick, tour }: { onClick: () => void; tour?: string }) {
  return (
    <div className="relative py-1 flex items-center justify-center">
      <div aria-hidden className="absolute inset-x-12 h-0.5 bg-border" />
      <Button size="sm" variant="secondary" className="relative z-10 h-11 sm:h-9 rounded-full" onClick={onClick} data-tour={tour}>
        <Plus aria-hidden className="w-4 h-4" />
        Insert stop
      </Button>
    </div>
  );
}

export function RouteBuilderModal({
  isRouteBuilderOpen,
  setIsRouteBuilderOpen,
  editingRouteId,
  routeBuilderData,
  setRouteBuilderData,
  insertingAtGapIndex,
  setInsertingAtGapIndex,
  stopPickerSearch,
  setStopPickerSearch,
  activePickerTarget,
  setActivePickerTarget,
  stops,
  campuses,
  handleReverseRoute,
  handleInsertIntermediateStop,
  handleShiftIntermediateUp,
  handleShiftIntermediateDown,
  handleRemoveIntermediateStop,
  handleSaveRoute,
  handleSaveRouteFromBuilder,
  builderStops,
  builderOrderedStopIds,
  builderMetrics,
  asModal = false,
}: any) {
  const saveAction = handleSaveRouteFromBuilder || handleSaveRoute;

  const filteredAvailableStops = stops.filter(
    (s: any) =>
      !routeBuilderData.intermediateStopIds.includes(s.id) &&
      s.id !== routeBuilderData.startStopId &&
      s.id !== routeBuilderData.endStopId &&
      s.name.toLowerCase().includes(stopPickerSearch.toLowerCase())
  );

  if (!isRouteBuilderOpen) return null;

  const title = editingRouteId ? `Edit corridor: ${routeBuilderData.name || "route"}` : "Build a corridor";

  const onDirectionChange = (val: string) => {
    const newDir = val as any;
    setRouteBuilderData((prev: any) => {
      const primary = campuses.find((c: any) => c.isPrimary) || campuses[0];
      const nonCampusStops = stops;
      let startId = prev.startStopId;
      let endId = prev.endStopId;
      let origCampId = prev.originCampusId;
      let destCampId = prev.destinationCampusId;

      if (newDir === "HOME_TO_CAMPUS") {
        // Destination must be a campus terminal
        destCampId = destCampId || primary?.id || campuses[0]?.id || "";
        endId = destCampId;
        origCampId = undefined;
        // If start was a campus, reset to first stop
        if (campuses.some((c) => c.id === startId)) {
          startId = nonCampusStops[0]?.id || "";
        }
      } else if (newDir === "CAMPUS_TO_HOME") {
        // Origin must be a campus terminal
        origCampId = origCampId || primary?.id || campuses[0]?.id || "";
        startId = origCampId;
        destCampId = undefined;
        // If end was a campus, reset to first stop
        if (campuses.some((c) => c.id === endId)) {
          endId = nonCampusStops[nonCampusStops.length - 1]?.id || nonCampusStops[0]?.id || "";
        }
      } else if (newDir === "CAMPUS_TO_CAMPUS") {
        origCampId = origCampId || primary?.id || campuses[0]?.id || "";
        startId = origCampId;
        const otherCampus = campuses.find((c) => c.id !== origCampId) || primary || campuses[0];
        destCampId = otherCampus?.id || "";
        endId = destCampId;
      }

      return {
        ...prev,
        direction: newDir,
        startStopId: startId,
        endStopId: endId,
        originCampusId: origCampId,
        destinationCampusId: destCampId,
      };
    });
  };

  const campusOptions = campuses.map((c) => (
    <option key={c.id} value={c.id}>
      {c.name} ({c.code}){c.isPrimary ? " · primary" : ""}
      {c.city ? ` · ${c.city}` : ""}
    </option>
  ));
  const stopOptions = stops.map((st) => (
    <option key={st.id} value={st.id}>
      {st.name} ({st.code}){st.landmark ? ` · ${st.landmark}` : ""}
    </option>
  ));

  const isOriginCampus = routeBuilderData.direction === "CAMPUS_TO_HOME" || routeBuilderData.direction === "CAMPUS_TO_CAMPUS";
  const originCampusObj = campuses.find((c) => c.id === routeBuilderData.startStopId || c.id === routeBuilderData.originCampusId);
  const originStopObj = stops.find((s) => s.id === routeBuilderData.startStopId);
  const originName = isOriginCampus ? originCampusObj?.name || "Choose origin campus" : originStopObj?.name || "Choose starting stop";

  const isDestCampus = routeBuilderData.direction === "HOME_TO_CAMPUS" || routeBuilderData.direction === "CAMPUS_TO_CAMPUS";
  const destCampusObj = campuses.find((c) => c.id === routeBuilderData.endStopId || c.id === routeBuilderData.destinationCampusId);
  const destStopObj = stops.find((s) => s.id === routeBuilderData.endStopId);
  const destName = isDestCampus ? destCampusObj?.name || "Choose destination campus" : destStopObj?.name || "Choose final stop";

  const picker = (label: string) => (
    <StopPicker
      label={label}
      stops={filteredAvailableStops}
      search={stopPickerSearch}
      setSearch={setStopPickerSearch}
      onPick={handleInsertIntermediateStop}
      onClose={() => setInsertingAtGapIndex(null)}
    />
  );

  const body = (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-h-0">
      {/* Left: stop sequence */}
      <div className="lg:col-span-6 flex flex-col space-y-4 min-h-0 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">Set the start and end, then insert stops between them.</p>
          <Button variant="secondary" onClick={handleReverseRoute}>
            <RotateCcw aria-hidden className="w-4 h-4" />
            Reverse direction
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 bg-subtle rounded-xl border border-border" data-tour="transport-admin-route-details">
          <Field label="Route name" required>
            <Input type="text" required autoComplete="off" placeholder="Express inbound" value={routeBuilderData.name} onChange={(e) => setRouteBuilderData({ ...routeBuilderData, name: e.target.value })} />
          </Field>
          <Field label="Code" required>
            <Input type="text" required autoComplete="off" placeholder="RT-105" value={routeBuilderData.code} onChange={(e) => setRouteBuilderData({ ...routeBuilderData, code: e.target.value })} className="font-mono" />
          </Field>
          <Field label="Direction">
            <Select value={routeBuilderData.direction} onChange={(e) => onDirectionChange(e.target.value)}>
              <option value="HOME_TO_CAMPUS">Home → Campus (inbound)</option>
              <option value="CAMPUS_TO_HOME">Campus → Home (outbound)</option>
              <option value="CAMPUS_TO_CAMPUS">Campus ⇄ Campus</option>
              <option value="CIRCULAR">Circular loop</option>
            </Select>
          </Field>
        </div>

        <ol className="space-y-2 lg:max-h-[60dvh] lg:overflow-y-auto lg:pr-1" aria-label="Stops in order" data-tour="transport-admin-route-stops">
          {/* 1. Start */}
          <li className="p-3 rounded-xl bg-success-soft border-2 border-success/40 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span aria-hidden className="w-7 h-7 rounded-full bg-success text-white dark:text-black flex items-center justify-center shrink-0">
                  {isOriginCampus ? <Building2 className="w-4 h-4" /> : <MapPin className="w-4 h-4" />}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-success">{isOriginCampus ? "Origin campus (departure)" : "Start stop (first pickup)"}</p>
                  <p className="text-sm font-semibold text-foreground truncate">{originName}</p>
                </div>
              </div>
              <span className="text-xs font-medium tabular-nums text-muted-foreground shrink-0">0.0 km · 0 min</span>
            </div>
            {isOriginCampus ? (
              <Field label="Origin campus">
                <Select
                  value={routeBuilderData.startStopId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRouteBuilderData((prev) => ({ ...prev, startStopId: val, originCampusId: val }));
                  }}
                >
                  <option value="">Choose origin campus</option>
                  {campusOptions}
                </Select>
              </Field>
            ) : (
              <Field label="Start stop">
                <Select
                  value={routeBuilderData.startStopId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRouteBuilderData((prev) => ({ ...prev, startStopId: val, originCampusId: undefined }));
                  }}
                >
                  <option value="">Choose start stop</option>
                  {stopOptions}
                </Select>
              </Field>
            )}
          </li>

          <li className="list-none">
            <GapButton tour="transport-admin-insert-stop" onClick={() => setInsertingAtGapIndex(0)} />
            {insertingAtGapIndex === 0 && picker("Insert a stop after the start")}
          </li>

          {/* 2. Intermediate stops (reorder with the up/down buttons) */}
          {routeBuilderData.intermediateStopIds.map((stopId, iIdx) => {
            const stopObj = stops.find((s) => s.id === stopId);
            const stopIndexInRoute = iIdx + 1;
            const offset = builderMetrics.stopOffsets[stopIndexInRoute] || stopIndexInRoute * 8;
            const gapIndexAfter = iIdx + 1;
            const name = stopObj?.name || "Stop";
            return (
              <React.Fragment key={stopId}>
                <li className="p-3 rounded-xl bg-card border border-border">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span aria-hidden className="w-7 h-7 rounded-full bg-primary text-primary-foreground font-semibold text-xs flex items-center justify-center shrink-0 tabular-nums">
                        {stopIndexInRoute + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">
                          {name} <span className="text-xs font-mono text-muted-foreground">({stopObj?.code})</span>
                        </p>
                        <p className="text-xs text-muted-foreground truncate">
                          +{offset} min{stopObj?.landmark ? ` · ${stopObj.landmark}` : ""}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <IconButton
                        label={`Move ${name} up`}
                        icon={<ArrowUp className="w-4 h-4" />}
                        disabled={iIdx === 0}
                        onClick={() => handleShiftIntermediateUp(iIdx)}
                      />
                      <IconButton
                        label={`Move ${name} down`}
                        icon={<ArrowDown className="w-4 h-4" />}
                        disabled={iIdx === routeBuilderData.intermediateStopIds.length - 1}
                        onClick={() => handleShiftIntermediateDown(iIdx)}
                      />
                      <IconButton
                        label={`Remove ${name}`}
                        icon={<Trash2 className="w-4 h-4" />}
                        className="text-danger hover:bg-danger-soft"
                        onClick={() => handleRemoveIntermediateStop(iIdx)}
                      />
                    </div>
                  </div>
                </li>
                <li className="list-none">
                  <GapButton onClick={() => setInsertingAtGapIndex(gapIndexAfter)} />
                  {insertingAtGapIndex === gapIndexAfter && picker(`Insert a stop after ${name}`)}
                </li>
              </React.Fragment>
            );
          })}

          {/* 3. End */}
          <li className="p-3 rounded-xl bg-brand-50 dark:bg-brand-950/40 border-2 border-primary/40 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span aria-hidden className="w-7 h-7 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                  {isDestCampus ? <Building2 className="w-4 h-4" /> : <MapPin className="w-4 h-4" />}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-primary">{isDestCampus ? "Destination campus (arrival)" : "Final stop (last drop-off)"}</p>
                  <p className="text-sm font-semibold text-foreground truncate">{destName}</p>
                </div>
              </div>
              <span className="text-xs font-medium tabular-nums text-muted-foreground shrink-0">
                {builderMetrics.totalDistanceKm} km · ~{builderMetrics.estimatedDurationMins} min
              </span>
            </div>
            {isDestCampus ? (
              <Field label="Destination campus">
                <Select
                  value={routeBuilderData.endStopId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRouteBuilderData((prev) => ({ ...prev, endStopId: val, destinationCampusId: val }));
                  }}
                >
                  <option value="">Choose destination campus</option>
                  {campusOptions}
                </Select>
              </Field>
            ) : (
              <Field label="Final stop">
                <Select
                  value={routeBuilderData.endStopId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRouteBuilderData((prev) => ({ ...prev, endStopId: val, destinationCampusId: undefined }));
                  }}
                >
                  <option value="">Choose final stop</option>
                  {stopOptions}
                </Select>
              </Field>
            )}
          </li>
        </ol>
      </div>

      {/* Right: map preview */}
      <div className="lg:col-span-6 flex flex-col space-y-3 min-h-0 min-w-0">
        <div className="flex items-center justify-between gap-2 bg-subtle px-3 py-2 rounded-xl">
          <p className="text-sm font-medium text-foreground flex items-center gap-2">
            <MapPin aria-hidden className="w-4 h-4 text-primary" />
            Map preview
          </p>
          <span className="text-xs text-muted-foreground tabular-nums">{builderStops.length} stops linked</span>
        </div>
        <div className="flex-1 rounded-2xl overflow-hidden border border-border min-h-[360px] relative flex flex-col" data-tour="transport-admin-route-map">
          <CampusFleetMap stops={builderStops} campuses={campuses} routeCoordinates={builderStops.map((s) => [s.latitude, s.longitude])} height="100%" />
        </div>
        <dl className="grid grid-cols-3 gap-2 text-center p-3 bg-subtle rounded-xl">
          <div>
            <dt className="text-xs text-muted-foreground">Distance</dt>
            <dd className="text-base font-semibold tabular-nums text-foreground">{builderMetrics.totalDistanceKm} km</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Duration</dt>
            <dd className="text-base font-semibold tabular-nums text-foreground">~{builderMetrics.estimatedDurationMins} min</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Stops between</dt>
            <dd className="text-base font-semibold tabular-nums text-foreground">{routeBuilderData.intermediateStopIds.length}</dd>
          </div>
        </dl>
      </div>
    </div>
  );

  const footer = (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <fieldset className="flex items-center gap-2">
        <legend className="sr-only">Corridor colour</legend>
        <span aria-hidden className="text-xs text-muted-foreground">
          Colour:
        </span>
        <div className="flex items-center gap-1">
          {ROUTE_COLORS.map((c) => {
            const selected = routeBuilderData.color === c.value;
            return (
              <button
                key={c.value}
                type="button"
                aria-pressed={selected}
                aria-label={c.name}
                title={c.name}
                onClick={() => setRouteBuilderData({ ...routeBuilderData, color: c.value })}
                className="w-11 h-11 sm:w-9 sm:h-9 rounded-full inline-flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className={cn("w-6 h-6 rounded-full inline-flex items-center justify-center", selected && "ring-2 ring-offset-2 ring-offset-card ring-foreground")} style={{ backgroundColor: c.value }}>
                  {selected && <Check aria-hidden className="w-3.5 h-3.5 text-white" />}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>
      <div className="flex flex-col-reverse sm:flex-row gap-2">
        <Button variant="secondary" onClick={() => setIsRouteBuilderOpen(false)}>
          Cancel
        </Button>
        <Button onClick={saveAction} disabled={builderStops.length < 2} data-tour="transport-admin-create-corridor">
          <Check aria-hidden className="w-4 h-4" />
          {editingRouteId ? "Save corridor" : "Create corridor"}
        </Button>
      </div>
    </div>
  );

  if (asModal) {
    return (
      <Sheet open onClose={() => setIsRouteBuilderOpen(false)} title={title} footer={footer} className="sm:max-w-7xl">
        {body}
      </Sheet>
    );
  }

  return (
    <section aria-labelledby="route-builder-title" className="w-full bg-card border border-border rounded-2xl shadow-sm p-4 sm:p-5 space-y-4 min-w-0">
      <div className="flex items-center gap-3 pb-3 border-b border-border">
        <div aria-hidden className="w-10 h-10 rounded-xl bg-brand-50 dark:bg-brand-950/60 text-primary flex items-center justify-center shrink-0">
          <GitBranch className="w-5 h-5" />
        </div>
        <h2 id="route-builder-title" className="text-base font-semibold text-foreground min-w-0 truncate">
          {title}
        </h2>
      </div>
      {body}
      <div className="pt-3 border-t border-border">{footer}</div>
    </section>
  );
}

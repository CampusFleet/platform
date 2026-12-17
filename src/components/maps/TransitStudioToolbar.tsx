"use client";

import React from "react";
import {
  Check, ChevronDown, ChevronUp, Eye, EyeOff, ListOrdered, Lock, MapPin, Maximize2, Minimize2, Move, Navigation, Plus,
  RotateCcw, Route as RouteIcon, Sliders, Truck, X,
} from "lucide-react";
import { Badge, Button, cn, IconButton, Segmented } from "@/components/ui";
import type { DemandScope } from "@/lib/maps/demand-scope";
import type { StudioMapMode } from "@/lib/maps/TransitStudioMapController";

type SetBool = React.Dispatch<React.SetStateAction<boolean>>;
type StudioMode = StudioMapMode;

export interface TransitStudioToolbarProps {
  dockRef: React.RefObject<HTMLDivElement>;
  /** Corridor switcher / settings panel (popover or sheet), rendered next to its toggle button. */
  hub: React.ReactNode;
  isHubExpanded: boolean;
  setIsHubExpanded: SetBool;
  onOpenCorridors: () => void;
  routeCount: number;
  name: string;
  code: string;
  routeMetrics: { distanceKm: number | null; durationMins: number | null };
  isSidebarOpen: boolean;
  setIsSidebarOpen: SetBool;
  studioStops: unknown[];
  isToolsExpanded: boolean;
  setIsToolsExpanded: SetBool;
  studioMode: StudioMode;
  setStudioMode: React.Dispatch<React.SetStateAction<StudioMode>>;
  showCatalogStops: boolean;
  setShowCatalogStops: SetBool;
  reorderNextNumber: number;
  onToggleReorderClick: () => void;
  hasDepot: boolean;
  showDepotLeg: boolean;
  setShowDepotLeg: SetBool;
  readOnly?: boolean;
  showDemandControl?: boolean;
  isDemandVisible: boolean;
  setIsDemandVisible: SetBool;
  /** Students measured against this route's stops or every route of the campus. */
  demandScope: DemandScope;
  setDemandScope: (scope: DemandScope) => void;
  demandMetrics: { walkable: number; moderate: number; underserved: number };
  handleReverseRoute: () => void;
  isFullscreen: boolean;
  setIsFullscreen: SetBool;
  isSaving: boolean;
  handleSave: () => void;
  onClose?: () => void;
}

/** Toolbar over the studio map: corridor settings, stops drawer, map tools and save. 44 px controls. */
export function TransitStudioToolbar({
  hub,
  dockRef,
  isHubExpanded,
  setIsHubExpanded,
  onOpenCorridors,
  routeCount,
  name,
  code,
  routeMetrics,
  isSidebarOpen,
  setIsSidebarOpen,
  studioStops,
  isToolsExpanded,
  setIsToolsExpanded,
  studioMode,
  setStudioMode,
  showCatalogStops,
  setShowCatalogStops,
  reorderNextNumber,
  onToggleReorderClick,
  hasDepot,
  showDepotLeg,
  setShowDepotLeg,
  readOnly = false,
  showDemandControl = true,
  isDemandVisible,
  setIsDemandVisible,
  demandScope,
  setDemandScope,
  demandMetrics,
  handleReverseRoute,
  isFullscreen,
  setIsFullscreen,
  isSaving,
  handleSave,
  onClose,
}: TransitStudioToolbarProps) {
  // Wraps on narrow screens; the stops drawer sits below its measured height (see dockRef).
  return (
    <div ref={dockRef} className="absolute top-3 inset-x-3 z-30 flex flex-wrap items-start gap-2 pointer-events-none">
      <div className="pointer-events-auto flex flex-wrap items-center gap-2 min-w-0">
        <Button
          variant={isHubExpanded ? "primary" : "secondary"}
          className="shadow-sm"
          aria-expanded={isHubExpanded}
          aria-haspopup="dialog"
          onClick={() => {
            if (isHubExpanded) {
              setIsHubExpanded(false);
            } else {
              setIsSidebarOpen(false);
              onOpenCorridors();
            }
          }}
        >
          <RouteIcon aria-hidden className="w-4 h-4 shrink-0" />
          <span>Corridors</span>
          <span className="text-xs font-medium tabular-nums opacity-80">({routeCount})</span>
          <ChevronDown aria-hidden className={cn("w-4 h-4 shrink-0 transition-transform duration-200", isHubExpanded && "rotate-180")} />
        </Button>

        <Button
          variant={isSidebarOpen ? "primary" : "secondary"}
          className="shadow-sm"
          aria-pressed={isSidebarOpen}
          onClick={() => {
            setIsHubExpanded(false);
            setIsSidebarOpen((prev) => !prev);
          }}
        >
          <Navigation aria-hidden className="w-4 h-4" />
          Stops ({studioStops.length})
        </Button>
      </div>

      {hub}

      {/* Map tools */}
      {(!readOnly || showDemandControl || hasDepot) && (
        <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-2xl bg-card border border-border shadow-sm p-1 min-w-0">
          {!isToolsExpanded ? (
            <Button variant="ghost" aria-expanded={false} onClick={() => setIsToolsExpanded(true)}>
              <Sliders aria-hidden className="w-4 h-4 text-primary" />
              Map tools
              <ChevronDown aria-hidden className="w-4 h-4 text-muted-foreground" />
            </Button>
          ) : (
            <>
              {!readOnly && (
                <>
                  <Button
                    variant={studioMode === "ADD_STOP" ? "primary" : "ghost"}
                    aria-pressed={studioMode === "ADD_STOP"}
                    onClick={() => setStudioMode((prev) => (prev === "ADD_STOP" ? "VIEW" : "ADD_STOP"))}
                  >
                    <Plus aria-hidden className="w-4 h-4" />
                    {studioMode === "ADD_STOP" ? "Tap road to add" : "New stop"}
                  </Button>

                  <Button
                    variant={showCatalogStops ? "secondary" : "ghost"}
                    aria-pressed={showCatalogStops}
                    onClick={() => setShowCatalogStops((prev) => !prev)}
                  >
                    <MapPin aria-hidden className={cn("w-4 h-4", showCatalogStops && "text-primary")} />
                    Old stops
                  </Button>

                  {studioStops.length >= 2 && (
                    <Button
                      variant={studioMode === "REORDER_CLICK" ? "primary" : "ghost"}
                      aria-pressed={studioMode === "REORDER_CLICK"}
                      onClick={onToggleReorderClick}
                    >
                      <ListOrdered aria-hidden className="w-4 h-4" />
                      {studioMode === "REORDER_CLICK" ? `Click #${reorderNextNumber}` : "Number stops"}
                    </Button>
                  )}

                  <Button
                    variant={studioMode === "EDIT_PINS" ? "primary" : "ghost"}
                    aria-pressed={studioMode === "EDIT_PINS"}
                    onClick={() => setStudioMode((prev) => (prev === "EDIT_PINS" ? "VIEW" : "EDIT_PINS"))}
                  >
                    <Move aria-hidden className="w-4 h-4" />
                    {studioMode === "EDIT_PINS" ? "Moving pins" : "Move pins"}
                  </Button>
                </>
              )}

              {hasDepot && (
                <Button
                  variant={showDepotLeg ? "secondary" : "ghost"}
                  aria-pressed={showDepotLeg}
                  onClick={() => setShowDepotLeg((prev) => !prev)}
                >
                  <Truck aria-hidden className={cn("w-4 h-4", showDepotLeg && "text-primary")} />
                  Depot leg
                </Button>
              )}

              {showDemandControl && (
                <>
                  <Button variant="ghost" aria-pressed={isDemandVisible} onClick={() => setIsDemandVisible((prev) => !prev)}>
                    {isDemandVisible ? <Eye aria-hidden className="w-4 h-4 text-success" /> : <EyeOff aria-hidden className="w-4 h-4" />}
                    Students
                  </Button>

                  {isDemandVisible && (
                    <Segmented
                      label="Students measured against"
                      className="mx-0 px-0 py-0"
                      value={demandScope}
                      onChange={setDemandScope}
                      options={[
                        { value: "ROUTE", label: "This route" },
                        { value: "ALL", label: "All routes" },
                      ]}
                    />
                  )}

                  <div className="hidden 2xl:flex items-center gap-3 px-3 h-11 rounded-xl bg-subtle text-xs font-medium tabular-nums">
                    <span className="flex items-center gap-1 text-success">
                      <span aria-hidden className="w-2 h-2 rounded-full bg-success" />
                      {demandMetrics.walkable} within 500 m
                    </span>
                    <span className="flex items-center gap-1 text-warning">
                      <span aria-hidden className="w-2 h-2 rounded-full bg-warning" />
                      {demandMetrics.moderate} moderate
                    </span>
                    <span className="flex items-center gap-1 text-danger">
                      <span aria-hidden className="w-2 h-2 rounded-full bg-danger" />
                      {demandMetrics.underserved} far
                    </span>
                  </div>
                </>
              )}

              <IconButton label="Hide map tools" icon={<ChevronUp className="w-4 h-4" />} aria-expanded onClick={() => setIsToolsExpanded(false)} />
            </>
          )}
        </div>
      )}

      {/* Active corridor summary (read-only indicator when tools collapsed on wider screens) */}
      {!isToolsExpanded && (
        <div
          title={`${name} (${code})`}
          className="hidden lg:inline-flex items-center gap-2 h-11 px-3 rounded-2xl bg-card/95 backdrop-blur-sm border border-border shadow-sm min-w-0 max-w-[17rem]"
        >
          <span className="w-2 h-2 rounded-full bg-primary shrink-0" aria-hidden />
          <span className="text-xs font-medium text-foreground truncate">{name}</span>
          <span className="text-xs font-mono text-muted-foreground shrink-0">{code}</span>
          <span className="text-xs text-muted-foreground tabular-nums shrink-0">
            {routeMetrics.distanceKm != null ? `${routeMetrics.distanceKm} km` : "Draft"}
          </span>
        </div>
      )}

      {/* Actions */}
      <div className="pointer-events-auto flex items-center gap-2 ml-auto">
        {readOnly ? (
          <Badge tone="info" className="h-11 px-3 rounded-xl shadow-sm bg-card">
            <Lock aria-hidden className="w-3.5 h-3.5" />
            Super Admin managed · Read only
          </Badge>
        ) : (
          <IconButton variant="secondary" className="shadow-sm" label="Reverse stop order" icon={<RotateCcw className="w-4 h-4" />} onClick={handleReverseRoute} />
        )}
        <IconButton
          variant="secondary"
          className="shadow-sm"
          label={isFullscreen ? "Exit full screen" : "Full screen"}
          icon={isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          onClick={() => setIsFullscreen((prev) => !prev)}
        />
        {!readOnly && (
          <Button className="shadow-sm" loading={isSaving} onClick={handleSave}>
            {!isSaving && <Check aria-hidden className="w-4 h-4" />}
            {isSaving ? "Saving…" : "Save corridor"}
          </Button>
        )}
        {onClose && <IconButton variant="secondary" className="shadow-sm" label="Close studio" icon={<X className="w-4 h-4" />} onClick={onClose} />}
      </div>
    </div>
  );
}

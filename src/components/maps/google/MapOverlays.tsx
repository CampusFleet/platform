import React from "react";
import { Crosshair, Building2, Navigation, MapPin } from "lucide-react";
import { Stop } from "@/lib/types";
import { cn, IconButton } from "@/components/ui";

interface MapOverlaysProps {
  showUserLocation?: boolean;
  userLocation: { lat: number; lng: number; accuracy: number } | null;
  isLocating: boolean;
  onLocateUser: () => void;
  showCampusLandmark?: boolean;
  campusTerminalStop?: Stop | null;
  onPanToCampus: () => void;
  locationNotice: string | null;
  interactiveMode?: "VIEW" | "PIN_DROP";
  showPinHint?: boolean;
  hasRouteLegend?: boolean;
}

export function MapOverlays({
  showUserLocation,
  userLocation,
  isLocating,
  onLocateUser,
  showCampusLandmark,
  campusTerminalStop,
  onPanToCampus,
  locationNotice,
  interactiveMode,
  showPinHint,
  hasRouteLegend,
}: MapOverlaysProps) {
  const isPinDrop = interactiveMode === "PIN_DROP";

  return (
    <>
      {/* Map controls: locate me, centre on campus (44 px) */}
      <div className="absolute top-3 right-3 z-10 flex flex-col gap-2">
        {showUserLocation && (
          <IconButton
            variant={userLocation ? "primary" : "secondary"}
            className="shadow-sm"
            label={isLocating ? "Finding your location" : userLocation ? "Centre on my location" : "Find my location"}
            aria-busy={isLocating || undefined}
            onClick={onLocateUser}
            icon={<Crosshair className={cn("w-5 h-5", isLocating && "animate-spin")} />}
          />
        )}

        {showCampusLandmark && campusTerminalStop && !isPinDrop && (
          <IconButton
            variant="secondary"
            className="shadow-sm"
            label={`Centre on ${campusTerminalStop.name}`}
            onClick={onPanToCampus}
            icon={<Building2 className="w-5 h-5" />}
          />
        )}
      </div>

      {/* GPS status message */}
      {locationNotice && (
        <div
          role="status"
          className="absolute top-3 left-3 right-16 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-20 px-3 py-2 rounded-2xl bg-card border border-border text-sm font-medium text-foreground shadow-sm flex items-center gap-2 max-w-md"
        >
          <Navigation aria-hidden className="w-4 h-4 text-primary shrink-0" />
          <span className="min-w-0">{locationNotice}</span>
        </div>
      )}

      {/* Short pin hint after switching to pin mode */}
      {isPinDrop && showPinHint && (
        <div
          role="status"
          className="absolute top-3 left-3 right-16 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-20 px-3 py-2 rounded-2xl bg-card border border-border text-xs font-medium text-foreground shadow-sm flex items-center gap-2 pointer-events-none max-w-md"
        >
          <MapPin aria-hidden className="w-4 h-4 text-success shrink-0" />
          <span>Tap anywhere on the map to drop the pin</span>
        </div>
      )}

      {/* Route legend: hidden in PIN_DROP mode so route data is not shown while choosing a home pin */}
      {!isPinDrop && hasRouteLegend && (
        <div className="absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 min-h-11 px-3 py-1 rounded-2xl bg-card border border-border shadow-sm text-xs font-medium text-foreground select-none max-w-[calc(100%-1.5rem)]">
          <span className="flex items-center gap-1.5" title="Part of the route the bus has already covered">
            <span aria-hidden className="w-4 h-1.5 rounded-full bg-muted-foreground/60 inline-block" />
            Covered
          </span>
          <span className="flex items-center gap-1.5" title="Rest of the route to campus">
            <span aria-hidden className="w-4 h-1.5 rounded-full bg-primary inline-block" />
            To campus
          </span>
          {campusTerminalStop && (
            <button
              type="button"
              onClick={onPanToCampus}
              aria-label={`Centre on ${campusTerminalStop.name}`}
              className="-my-1 min-h-11 inline-flex items-center gap-1 px-1 rounded-lg text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Building2 aria-hidden className="w-4 h-4" />
              <span className="truncate max-w-[10rem]">{campusTerminalStop.code}</span>
            </button>
          )}
        </div>
      )}
    </>
  );
}

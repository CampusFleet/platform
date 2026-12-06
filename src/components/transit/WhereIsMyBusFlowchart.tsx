"use client";

import React, { useMemo, useState } from "react";
import { Route, Stop, LiveBusLocation, Bus, Trip } from "@/lib/types";
import { calculateHaversineDistanceKm } from "@/lib/eta-calculator";
import { MapPin, Clock, Navigation, RefreshCw, Map as MapIcon, CheckCircle2, BusFront, Flag, ExternalLink } from "lucide-react";
import { Badge, Button, IconButton, cn } from "@/components/ui";

export interface WhereIsMyBusFlowchartProps {
  route: Route;
  stops?: Stop[];
  buses?: Bus[];
  bus?: Bus | null;
  busLocation?: LiveBusLocation | null;
  trip?: Trip | null;
  selectedStopId?: string;
  onSelectStop?: (stop: Stop) => void;
  onToggleMapView?: () => void;
  isMapViewActive?: boolean;
  activeStopIndex?: number;
  baseDepartureTime?: string; // e.g. "07:15"
}

/**
 * Format minutes offset from base time into 12-hour AM/PM string
 */
function formatTimeWithOffset(baseTimeStr = "07:15", offsetMins = 0): string {
  const [hStr, mStr] = baseTimeStr.split(":");
  let totalMins = (parseInt(hStr, 10) || 7) * 60 + (parseInt(mStr, 10) || 15) + offsetMins;
  
  // Wrap 24h
  totalMins = (totalMins + 1440) % 1440;
  
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const ampm = hours >= 12 ? "PM" : "AM";
  const displayHours = hours % 12 === 0 ? 12 : hours % 12;
  const displayMins = mins < 10 ? `0${mins}` : `${mins}`;
  
  return `${displayHours}:${displayMins} ${ampm}`;
}

export function WhereIsMyBusFlowchart({
  route,
  stops: stopsCatalog = [],
  buses = [],
  bus,
  busLocation,
  trip,
  selectedStopId,
  onSelectStop,
  onToggleMapView,
  isMapViewActive = false,
  activeStopIndex = 1,
  baseDepartureTime = "07:15",
}: WhereIsMyBusFlowchartProps) {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date>(new Date());

  const stops = useMemo(() => {
    const rawStops = route?.stops || [];
    return rawStops
      .map((rs: any, idx: number) => {
        const stopObj =
          rs?.stop ||
          (stopsCatalog || []).find((s) => s.id === (rs?.stopId || rs?.stop_id)) || {
            id: rs?.stopId || rs?.stop_id || `stop-${idx}`,
            name: rs?.name || `Stop ${idx + 1}`,
            code: rs?.code || "",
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
          stopId: rs?.stopId || rs?.stop_id || stopObj.id,
          stopOrder: rs?.stopOrder ?? idx + 1,
          arrivalOffsetMinutes: rs?.arrivalOffsetMinutes ?? idx * 5,
          bufferTimeMinutes: rs?.bufferTimeMinutes ?? 2,
          stop: stopObj,
        };
      })
      .filter((rs) => Boolean(rs && rs.stop));
  }, [route, stopsCatalog]);

  // Determine current active stop index from liveLocation if available
  const currentIndex = useMemo(() => {
    if (!busLocation || stops.length === 0) return activeStopIndex;

    if (busLocation.nextStopId) {
      const idx = stops.findIndex((s) => s.stopId === busLocation.nextStopId);
      if (idx !== -1) return Math.max(0, idx);
    }

    if (busLocation.currentStopId) {
      const idx = stops.findIndex((s) => s.stopId === busLocation.currentStopId);
      if (idx !== -1) return idx;
    }

    return activeStopIndex;
  }, [busLocation, stops, activeStopIndex]);

  // Cumulative distances from origin
  const stopDistances = useMemo(() => {
    if (stops.length === 0) return [];
    const distances: number[] = [0];
    let cumulative = 0;

    for (let i = 1; i < stops.length; i++) {
      const prev = stops[i - 1]?.stop;
      const curr = stops[i]?.stop;
      if (!prev || !curr) {
        distances.push(cumulative);
        continue;
      }
      const dist = calculateHaversineDistanceKm(
        prev.latitude ?? 0,
        prev.longitude ?? 0,
        curr.latitude ?? 0,
        curr.longitude ?? 0
      );
      cumulative += dist;
      distances.push(Math.round(cumulative * 10) / 10);
    }
    return distances;
  }, [stops]);

  // Live speed & delay
  const liveSpeed = Math.round(busLocation?.speedKmh ?? 0);
  const delayMinutes = busLocation?.delayMinutes ?? 0;
  const isDelayed = delayMinutes > 2;

  // Real-time broadcasted coordinates from driver telematics
  const busLat = busLocation?.latitude ?? stops[currentIndex]?.stop?.latitude ?? stops[0]?.stop?.latitude ?? 0;
  const busLng = busLocation?.longitude ?? stops[currentIndex]?.stop?.longitude ?? stops[0]?.stop?.longitude ?? 0;
  const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${busLat},${busLng}`;

  const handleRefresh = () => {
    setIsRefreshing(true);
    setTimeout(() => {
      setLastRefreshedAt(new Date());
      setIsRefreshing(false);
    }, 600);
  };

  if (stops.length === 0) {
    return (
      <div className="w-full p-6 text-center bg-card text-muted-foreground rounded-2xl border border-border text-sm">
        No stops are mapped to this route yet.
      </div>
    );
  }

  const totalKm = route.totalDistanceKm || stopDistances[stopDistances.length - 1] || null;
  const departureLabel = /^\d{1,2}:\d{2}/.test(baseDepartureTime) ? formatTimeWithOffset(baseDepartureTime, 0) : null;
  const summary = [bus?.busNumber ? `Bus ${bus.busNumber}` : null, totalKm ? `${totalKm} km` : null, departureLabel ? `Departs ${departureLabel}` : null].filter(Boolean);
  const timeTone = isDelayed ? "text-warning" : "text-success";

  return (
    <div className="w-full rounded-2xl overflow-hidden bg-card text-foreground border border-border shadow-sm flex flex-col">
      {/* Header */}
      <div className="bg-subtle border-b border-border p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              {route.code && <Badge>{route.code}</Badge>}
              <h2 className="text-base font-semibold text-foreground flex items-center gap-2 min-w-0">
                <BusFront aria-hidden className="w-5 h-5 text-primary shrink-0" />
                <span className="truncate">{route.name}</span>
              </h2>
            </div>
            {summary.length > 0 && <p className="text-xs text-muted-foreground">{summary.join(" · ")}</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            {liveSpeed > 0 ? (
              <Badge tone="green" dot>
                Moving · {liveSpeed} km/h
              </Badge>
            ) : (
              <Badge tone="amber">Not moving</Badge>
            )}
            {onToggleMapView && (
              <Button variant="secondary" onClick={onToggleMapView} title="Switch between timeline and map">
                <MapIcon aria-hidden className="w-4 h-4" />
                <span>{isMapViewActive ? "Timeline" : "Map"}</span>
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Column labels */}
      <div aria-hidden className="grid grid-cols-12 bg-subtle border-b border-border text-xs font-medium text-muted-foreground px-3 sm:px-6 py-2">
        <div className="col-span-3 text-left">Arrives</div>
        <div className="col-span-6 text-left pl-11">Stop</div>
        <div className="col-span-3 text-right">Leaves</div>
      </div>

      {/* Timeline */}
      <ol className="relative py-3 px-2 sm:px-6 max-h-[580px] overflow-y-auto">
        {stops.map((rs, idx) => {
          const isPassed = idx < currentIndex;
          const isCurrent = idx === currentIndex;
          const isSelected = rs.stop?.id === selectedStopId;
          const isFirst = idx === 0;
          const isLast = idx === stops.length - 1;

          const scheduledArrival = formatTimeWithOffset(baseDepartureTime, rs.arrivalOffsetMinutes);
          const liveArrivalMins = rs.arrivalOffsetMinutes + delayMinutes;
          const liveArrival = formatTimeWithOffset(baseDepartureTime, liveArrivalMins);
          const scheduledDeparture = formatTimeWithOffset(baseDepartureTime, rs.arrivalOffsetMinutes + (rs.bufferTimeMinutes || 2));
          const liveDeparture = formatTimeWithOffset(baseDepartureTime, liveArrivalMins + (rs.bufferTimeMinutes || 2));
          const distanceKm = stopDistances[idx];
          const stopsAway = idx - currentIndex;
          const name = rs.stop?.name || `Stop ${idx + 1}`;

          const rowInner = (
            <>
              {/* Arrival */}
              <div className="col-span-3 text-left">
                <div className="text-xs text-muted-foreground tabular-nums">{isFirst ? "Start" : scheduledArrival}</div>
                {!isFirst && (
                  <div className={cn("text-xs font-semibold tabular-nums", timeTone)}>
                    {liveArrival}
                    {isDelayed && <span className="block sm:inline sm:ml-1 font-normal">(+{delayMinutes} min)</span>}
                  </div>
                )}
              </div>

              {/* Spine + stop */}
              <div className="col-span-6 flex items-center gap-3 relative min-w-0">
                <div className="relative flex flex-col items-center justify-center shrink-0 w-8">
                  {!isFirst && <div aria-hidden className={cn("w-1 h-6 -top-6 absolute", isPassed || isCurrent ? "bg-success" : "bg-border")} />}
                  <div className="relative z-10">
                    {isPassed ? (
                      <span className="w-6 h-6 rounded-full bg-success-soft text-success border border-success/40 flex items-center justify-center">
                        <CheckCircle2 aria-hidden className="w-4 h-4" />
                        <span className="sr-only">Passed</span>
                      </span>
                    ) : isCurrent ? (
                      <span className="w-7 h-7 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-bold">
                        {idx + 1}
                        <span className="sr-only">, next stop</span>
                      </span>
                    ) : isSelected ? (
                      <span className="w-7 h-7 rounded-full bg-success text-white dark:text-black flex items-center justify-center">
                        <MapPin aria-hidden className="w-4 h-4" />
                      </span>
                    ) : isLast ? (
                      <span className="w-6 h-6 rounded-full bg-subtle border border-border flex items-center justify-center text-muted-foreground">
                        <Flag aria-hidden className="w-3.5 h-3.5" />
                      </span>
                    ) : (
                      <span className="w-6 h-6 rounded-full bg-card border border-border flex items-center justify-center text-xs font-medium text-muted-foreground">{idx + 1}</span>
                    )}
                  </div>
                  {!isLast && <div aria-hidden className={cn("w-1 h-6 -bottom-6 absolute", isPassed ? "bg-success" : "bg-border")} />}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                    <span className={cn("text-sm font-medium truncate", isSelected ? "font-semibold text-success" : isPassed ? "text-muted-foreground" : "text-foreground")}>{name}</span>
                    {isLast && <Badge>Campus</Badge>}
                    {isSelected && <Badge tone="green">Your stop</Badge>}
                  </div>
                  {(distanceKm != null || rs.stop?.landmark) && (
                    <div className="text-xs text-muted-foreground mt-0.5 truncate">
                      {[distanceKm != null ? `${distanceKm} km` : null, rs.stop?.landmark || null].filter(Boolean).join(" · ")}
                    </div>
                  )}
                  {isSelected && !isPassed && stopsAway > 0 && (
                    <p className="mt-1.5 text-xs font-medium text-success flex items-center gap-1.5">
                      <Clock aria-hidden className="w-3.5 h-3.5 shrink-0" />
                      {stopsAway === 1 ? "1 stop away" : `${stopsAway} stops away`}
                    </p>
                  )}
                </div>
              </div>

              {/* Departure */}
              <div className="col-span-3 text-right">
                <div className="text-xs text-muted-foreground tabular-nums">{isLast ? "End" : scheduledDeparture}</div>
                {!isLast && <div className={cn("text-xs font-semibold tabular-nums", timeTone)}>{liveDeparture}</div>}
              </div>
            </>
          );

          const rowClass = cn(
            "w-full grid grid-cols-12 items-center gap-1 min-h-[56px] py-3 px-2 sm:px-3 rounded-xl text-left transition-colors relative",
            isSelected ? "bg-success-soft border border-success/40" : "hover:bg-subtle",
            isPassed && !isSelected && "opacity-70 hover:opacity-100"
          );

          return (
            <li key={rs.stopId || rs.stop?.id || idx}>
              {/* Live bus marker between the previous stop and the next one */}
              {isCurrent && !isFirst && (
                <div className="my-2 p-3 bg-brand-50 dark:bg-brand-950/40 rounded-xl border border-border flex items-center justify-between gap-3 min-w-0">
                  <div className="flex items-center gap-3 min-w-0">
                    <span aria-hidden className="w-8 h-8 shrink-0 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                      <BusFront className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground truncate">Next stop: {rs.stop?.name || "Not set"}</p>
                      <p className="text-xs text-muted-foreground">
                        {liveSpeed} km/h · {isDelayed ? `${delayMinutes} min late` : "On time"}
                      </p>
                    </div>
                  </div>
                  <a
                    href={googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    aria-label="Open bus location in Google Maps"
                    title="Open bus location in Google Maps"
                    className="shrink-0 inline-flex items-center justify-center gap-1.5 h-11 min-w-[44px] px-3 rounded-xl bg-card border border-border text-sm font-medium text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ExternalLink aria-hidden className="w-4 h-4" />
                    <span className="hidden sm:inline">Google Maps</span>
                  </a>
                </div>
              )}

              {onSelectStop ? (
                <button
                  type="button"
                  onClick={() => rs.stop && onSelectStop(rs.stop)}
                  aria-pressed={isSelected}
                  className={cn(rowClass, "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
                >
                  {rowInner}
                </button>
              ) : (
                <div className={rowClass}>{rowInner}</div>
              )}
            </li>
          );
        })}
      </ol>

      {/* Footer */}
      <div className="bg-subtle border-t border-border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex flex-col items-center justify-center w-14 h-14 shrink-0 rounded-xl bg-card border border-border">
            <span className="text-base font-bold tabular-nums text-foreground leading-none">{liveSpeed}</span>
            <span className="text-xs text-muted-foreground">km/h</span>
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground flex items-center gap-1.5 min-w-0">
              <Navigation aria-hidden className="w-4 h-4 text-primary shrink-0" />
              <span className="truncate">
                {currentIndex < stops.length ? `Next: ${stops[currentIndex]?.stop?.name || "Not set"}` : "Arrived"}
              </span>
            </p>
            <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">Updated {lastRefreshedAt.toLocaleTimeString()}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <IconButton
            variant="secondary"
            label="Refresh"
            onClick={handleRefresh}
            icon={<RefreshCw className={cn("w-4 h-4", isRefreshing && "animate-spin")} />}
          />
          <a
            href={googleMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open bus location in Google Maps"
            className="inline-flex items-center justify-center gap-1.5 h-11 min-w-[44px] px-3 rounded-xl bg-card border border-border text-sm font-medium text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ExternalLink aria-hidden className="w-4 h-4" />
            <span className="hidden sm:inline">Google Maps</span>
          </a>
          {onToggleMapView && (
            <Button onClick={onToggleMapView} className="flex-1 sm:flex-initial">
              <MapIcon aria-hidden className="w-4 h-4" />
              <span>{isMapViewActive ? "Show stop timeline" : "Show map"}</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export default WhereIsMyBusFlowchart;

/**
 * Pure helpers for corridor studio stop ordering, campus/depot separation, backtrack detection,
 * depot campus filtering, and InfoWindow HTML escaping. Safe on server and client.
 *
 * Follows GTFS / ODS separation:
 * - Revenue route = boardable stops + campus terminal (in true travel order).
 * - Depot deadhead = pull-out / pull-in leg between depot and outer stop, never mixed into revenue km/min.
 */
import { calculateHaversineDistanceKm } from "@/lib/eta-calculator";
import type { Campus, Route, Stop } from "@/lib/types";

export type RouteDirection = Route["direction"];

export interface CoordPoint {
  latitude: number;
  longitude: number;
}

export interface StudioStopLike extends CoordPoint {
  id: string;
  name: string;
  code: string;
  landmark?: string;
  zoneCode?: string;
  dwellMinutes?: number;
  order: number;
  isBusMergeStop?: boolean;
}

export interface StudioDepotLike extends CoordPoint {
  id: string;
  name: string;
  code: string;
  landmark?: string;
  fleetCapacity?: number;
  campusId?: string;
}

export function isValidCoord(lat: unknown, lng: unknown): boolean {
  const la = Number(lat);
  const ln = Number(lng);
  return Number.isFinite(la) && Number.isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180 && !(la === 0 && ln === 0);
}

/** Escapes dynamic text before embedding in Google Maps InfoWindow HTML strings. */
export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return ch;
    }
  });
}

export function distanceMetersBetween(a: CoordPoint, b: CoordPoint): number {
  return calculateHaversineDistanceKm(a.latitude, a.longitude, b.latitude, b.longitude) * 1000;
}

/** True when a stop is the campus terminal itself (by ID, code, or within 150 m of the gate). */
export function isCampusTerminalStop(
  stop: { id?: string; code?: string; latitude: number; longitude: number },
  campus: { id: string; code?: string; latitude: number; longitude: number }
): boolean {
  if (!isValidCoord(campus.latitude, campus.longitude)) return false;
  if (stop.id === campus.id || stop.id === `stop-${campus.id}`) return true;
  if (campus.code && stop.code && stop.code.toUpperCase() === campus.code.toUpperCase()) return true;
  return distanceMetersBetween(stop, campus) <= 150;
}

/** Exact ID/code match only so real boarding stops near a depot are never stripped. */
function findMatchingDepotByIdentity<T extends StudioDepotLike>(
  stop: { id?: string; code?: string },
  depots: T[]
): T | null {
  for (const d of depots) {
    if (stop.id === d.id || stop.id === `stop-${d.id}` || d.id === `depot-${stop.id}`) return d;
    if (d.code && stop.code && stop.code.toUpperCase() === d.code.toUpperCase()) return d;
  }
  return null;
}

/** Depots belonging strictly to `campusId` (prevents cross-campus depot selection). */
export function filterDepotsForCampus<T extends { campusId?: string | null }>(depots: T[], campusId: string | null | undefined): T[] {
  if (!campusId) return [];
  return (depots || []).filter((d) => d.campusId === campusId);
}

/**
 * Normalizes a route's stops into revenue-only intermediate stops (excluding terminal campus and
 * any legacy synthetic depot stop rows) and resolves the route's real assigned depot (never defaulting to depots[0]).
 */
export function normalizeStudioRouteStops<D extends StudioDepotLike>(
  route: Pick<Route, "direction" | "stops" | "restZoneId" | "destinationCampusId" | "campusId">,
  catalogStops: Stop[],
  campus: Pick<Campus, "id" | "code" | "latitude" | "longitude">,
  campusDepots: D[]
): {
  stops: StudioStopLike[];
  matchedDepot: D | null;
} {
  const byId = new Map((catalogStops || []).map((s) => [s.id, s]));
  const orderedRaw = [...(route.stops || [])].sort(
    (a, b) => Number(a.stopOrder ?? (a as any).stopSequence ?? 0) - Number(b.stopOrder ?? (b as any).stopSequence ?? 0)
  );

  const mapped: StudioStopLike[] = [];
  for (const rs of orderedRaw) {
    const rawStop =
      rs.stop ||
      byId.get(rs.stopId) ||
      (isValidCoord((rs as any).latitude, (rs as any).longitude)
        ? {
            id: rs.stopId,
            name: (rs as any).name || "Stop",
            code: (rs as any).code || "",
            latitude: Number((rs as any).latitude),
            longitude: Number((rs as any).longitude),
            landmark: (rs as any).landmark || "",
            zoneCode: (rs as any).zoneCode || "",
            isBusMergeStop: Boolean((rs as any).isBusMergeStop),
          }
        : null);
    if (!rawStop || !isValidCoord(rawStop.latitude, rawStop.longitude)) continue;
    mapped.push({
      id: rawStop.id,
      name: rawStop.name,
      code: rawStop.code,
      latitude: Number(rawStop.latitude),
      longitude: Number(rawStop.longitude),
      landmark: rawStop.landmark || "",
      zoneCode: rawStop.zoneCode || "",
      isBusMergeStop: Boolean(rawStop.isBusMergeStop || (rs as any).isBusMergeStop),
      dwellMinutes: Number(rs.bufferTimeMinutes) > 0 ? Number(rs.bufferTimeMinutes) : 2,
      order: mapped.length + 1,
    });
  }

  let intermediates = mapped;
  let legacyDepot: D | null = null;
  const isC2C = route.direction === "CAMPUS_TO_CAMPUS";

  // Strip legacy synthetic depot stops and terminal campus stop from either end
  // (depot first so a campus stop sitting just inside a legacy depot stop is also stripped).
  if (!isC2C) {
    let trimmed = true;
    while (trimmed && intermediates.length > 0) {
      trimmed = false;
      const firstDepot = findMatchingDepotByIdentity(intermediates[0], campusDepots);
      if (firstDepot) {
        legacyDepot = legacyDepot || firstDepot;
        intermediates = intermediates.slice(1);
        trimmed = true;
        continue;
      }
      const lastDepot = findMatchingDepotByIdentity(intermediates[intermediates.length - 1], campusDepots);
      if (lastDepot) {
        legacyDepot = legacyDepot || lastDepot;
        intermediates = intermediates.slice(0, -1);
        trimmed = true;
        continue;
      }
      if (isCampusTerminalStop(intermediates[0], campus)) {
        intermediates = intermediates.slice(1);
        trimmed = true;
        continue;
      }
      if (isCampusTerminalStop(intermediates[intermediates.length - 1], campus)) {
        intermediates = intermediates.slice(0, -1);
        trimmed = true;
      }
    }
  }

  let matchedDepot: D | null = null;
  if (route.restZoneId) {
    matchedDepot = campusDepots.find((d) => d.id === route.restZoneId) || null;
  }
  if (!matchedDepot && legacyDepot) {
    matchedDepot = legacyDepot;
  }

  return {
    stops: intermediates.map((s, idx) => ({ ...s, order: idx + 1 })),
    matchedDepot,
  };
}

/**
 * Separates revenue corridor polyline points from optional depot deadhead leg points.
 * - HOME_TO_CAMPUS: revenue = [...stops, campus]; deadhead = [depot, stops[0]]
 * - CAMPUS_TO_HOME: revenue = [campus, ...stops]; deadhead = [stops[last], depot]
 * - CAMPUS_TO_CAMPUS: revenue = [...stops] (or [campus, ...stops] if < 2); no local depot deadhead
 */
export function buildStudioPathPoints(
  campus: CoordPoint | null,
  stops: CoordPoint[],
  direction: RouteDirection,
  depot: CoordPoint | null
): {
  revenuePoints: { lat: number; lng: number }[];
  depotLegPoints: { lat: number; lng: number }[];
} {
  const toPt = (p: CoordPoint) => ({ lat: Number(p.latitude), lng: Number(p.longitude) });
  const validStops = stops.filter((s) => isValidCoord(s.latitude, s.longitude));
  const validCampus = campus && isValidCoord(campus.latitude, campus.longitude) ? campus : null;
  const validDepot = depot && isValidCoord(depot.latitude, depot.longitude) ? depot : null;

  let revenuePoints: { lat: number; lng: number }[] = [];
  if (direction === "CAMPUS_TO_CAMPUS") {
    revenuePoints = validStops.length >= 2 ? validStops.map(toPt) : [...(validCampus ? [toPt(validCampus)] : []), ...validStops.map(toPt)];
  } else if (direction === "CAMPUS_TO_HOME") {
    revenuePoints = [...(validCampus ? [toPt(validCampus)] : []), ...validStops.map(toPt)];
  } else {
    revenuePoints = [...validStops.map(toPt), ...(validCampus ? [toPt(validCampus)] : [])];
  }

  let depotLegPoints: { lat: number; lng: number }[] = [];
  if (validDepot && validStops.length > 0 && direction !== "CAMPUS_TO_CAMPUS") {
    depotLegPoints =
      direction === "CAMPUS_TO_HOME"
        ? [toPt(validStops[validStops.length - 1]), toPt(validDepot)]
        : [toPt(validDepot), toPt(validStops[0])];
  }

  return { revenuePoints, depotLegPoints };
}

export interface BacktrackWarning {
  index: number;
  stopId: string;
  stopName: string;
  prevStopName: string;
  jumpKm: number;
}

/**
 * Flags consecutive stops whose straight-line distance to campus jumps in the wrong direction
 * by more than `toleranceMeters` (default 1000 m to allow hill switchbacks).
 */
export function detectBacktrackStops(
  stops: StudioStopLike[],
  campus: CoordPoint,
  direction: RouteDirection,
  toleranceMeters = 1000
): BacktrackWarning[] {
  if (direction === "CAMPUS_TO_CAMPUS" || direction === "CIRCULAR" || stops.length < 2 || !isValidCoord(campus.latitude, campus.longitude)) {
    return [];
  }
  const warnings: BacktrackWarning[] = [];
  for (let i = 1; i < stops.length; i++) {
    const prevDist = distanceMetersBetween(stops[i - 1], campus);
    const currDist = distanceMetersBetween(stops[i], campus);
    const delta = direction === "CAMPUS_TO_HOME" ? prevDist - currDist : currDist - prevDist;
    if (delta > toleranceMeters) {
      warnings.push({
        index: i,
        stopId: stops[i].id,
        stopName: stops[i].name,
        prevStopName: stops[i - 1].name,
        jumpKm: Math.round((delta / 1000) * 10) / 10,
      });
    }
  }
  return warnings;
}

/** Suggests a non-backtracking stop order sorted by distance to campus. */
export function suggestStopOrder<T extends StudioStopLike>(stops: T[], campus: CoordPoint, direction: RouteDirection): T[] {
  if (direction === "CAMPUS_TO_CAMPUS" || direction === "CIRCULAR" || !isValidCoord(campus.latitude, campus.longitude)) {
    return stops.map((s, i) => ({ ...s, order: i + 1 }));
  }
  const sorted = [...stops].sort((a, b) => {
    const da = distanceMetersBetween(a, campus);
    const db = distanceMetersBetween(b, campus);
    return direction === "CAMPUS_TO_HOME" ? da - db : db - da;
  });
  return sorted.map((s, i) => ({ ...s, order: i + 1 }));
}
